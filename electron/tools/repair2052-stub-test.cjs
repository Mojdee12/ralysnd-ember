'use strict';
/* BUILD 2052 — the repair locks (W1, W1b, W2, W3, W4, W5, W6).
 *
 *   W1  cannot-start class: verdicts for the NTSTATUS loader
 *       codes; the register ladder ABORTS on the first
 *       cannot-start exit (one spawn, a cannot-start error —
 *       never "ladder exhausted"); the dep audit convicts a
 *       fixture tree missing a runtime DLL and passes it once
 *       the DLL ships beside the exe.
 *   W1b endpoint scan: candidate extraction; the five scan
 *       modes; the persisted mode feeds AETHER_SCAN; the pin
 *       feeds AETHER_PEER/AETHER_WG_PEER + QUICK_RECONNECT=0;
 *       candidates collect in onOutput; scanEndpoints refuses
 *       while running.
 *   W2  Lantern timing regression, the owner's exact shape:
 *       status answers "disconnected" at +0.3 s while the
 *       connect call settles ok later ⇒ NO failed resolution
 *       before the settle; the verdict comes from polls after
 *       it. Post-settle "disconnected" still fails honestly.
 *   W3  WARP rotation: candidates order (registered first,
 *       MLM-proven fallback first among fallbacks); a tagged
 *       proof failure rotates BEFORE any re-mint question; a
 *       non-proof failure is terminal on the first endpoint;
 *       the winner persists as the preference.
 *   W4  Psiphon: proof-before-TUN ordering in ProcEngine
 *       (extraProof completes before tun.start is issued);
 *       the default order is unchanged for other engines; the
 *       app.js funnel carries the exclusivity branch (other
 *       Connected engines stop before a Psiphon connect).
 *   W5  Mozilla api() leaves the service.log trail (method +
 *       path + status, no token); UR connect/disconnect log
 *       their outcome.
 *   W6  ONE connect button: no .ring.pill in any template, no
 *       ring wiring/paint in app.js, #route-connect bound in
 *       wireControls; fluid bar/row CSS (min-width:0 +
 *       ellipsis); the backdrop is the APPROVED sample asset,
 *       byte-pinned (scalefix ruling: the shipped asset IS the
 *       route2 sample's — no deviation); build script
 *       carries the dep-audit gate + BuildNumber 2052.
 * Run: node electron/tools/repair2052-stub-test.cjs */
const fs = require('fs');
const os = require('os');
const path = require('path');

const toolsDir = __dirname;
const rendererDir = path.join(toolsDir, '..', 'renderer');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const ctlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const cssSrc = fs.readFileSync(path.join(rendererDir, 'app.css'), 'utf8').replace(/\r\n/g, '\n');
const tpl = JSON.parse(fs.readFileSync(path.join(rendererDir, 'templates.json'), 'utf8'));
const buildSrc = fs.readFileSync(path.join(toolsDir, '..', '..', 'scripts', 'build-windows.ps1'), 'utf8').replace(/\r\n/g, '\n');
const fetchSrc = fs.readFileSync(path.join(toolsDir, '..', '..', 'scripts', 'fetch-windows-sidecars.ps1'), 'utf8').replace(/\r\n/g, '\n');
const { auditTree } = require(path.join(toolsDir, 'depaudit2052.cjs'));

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra !== undefined ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- shared stub bridge ---------- */
const S = {
  svcCalls: [],          // [method, params]
  shellLogs: [],
  store: new Map(),
  procState: { running: true, exitCode: null },
  lanternConnectDelayMs: 280,
  lanternStatusMode: 'early-disconnected', // or 'always-disconnected'
  lanternConnectSettledAt: 0,
  httpLocalImpl: null,
};
async function svcStub(method, params) {
  S.svcCalls.push([method, params]);
  if (method === 'shell.log') { S.shellLogs.push(String(params.line)); return { ok: true }; }
  if (method === 'proc.state') return S.procState;
  if (method === 'proc.start' || method === 'proc.stop') return { ok: true };
  if (method === 'tun.start' || method === 'tun.stop') return { ok: true };
  if (method === 'tun.state') return { state: 'up' };
  if (method === 'lantern.call') {
    const p = params || {};
    if (p.method === 'POST' && p.path === '/vpn/connect') {
      await sleep(S.lanternConnectDelayMs);
      S.lanternConnectSettledAt = Date.now();
      return { status: 200, body: '{}' };
    }
    if (p.method === 'GET' && p.path === '/vpn/status') {
      const connected = S.lanternStatusMode === 'early-disconnected' && S.lanternConnectSettledAt > 0;
      return { status: 200, body: JSON.stringify({ status: connected ? 'connected' : 'disconnected' }) };
    }
    return { status: 200, body: '{}' };
  }
  return { ok: true };
}
function resetS() {
  S.svcCalls = []; S.shellLogs = []; S.store = new Map();
  S.procState = { running: true, exitCode: null };
  S.lanternConnectSettledAt = 0; S.lanternStatusMode = 'early-disconnected';
  S.httpLocalImpl = null;
}
global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { mozillaBootstrap: 'off' },
  ember: {
    call: svcStub,
    meta: async () => ({ userData: 'C:\\ud' }),
    store: {
      get: async (k) => (S.store.has(k) ? S.store.get(k) : null),
      set: async (k, v) => { S.store.set(k, v); },
    },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    httpLocal: async (m, p, b, t) => (S.httpLocalImpl ? S.httpLocalImpl(m, p, b, t) : { status: 200, json: {}, text: '' }),
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10820' }),
    prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ld' }),
    aetherReadIdentity: async () => null,
    onEvent: () => {},
  },
};
eval(ctlSrc);
const EC = global.window.EmberControllers;
const CTRLS = EC.controllers;

(async () => {
  ok(!!EC && !!CTRLS, 'harness: controllers load');

  /* ================= W1 — cannot-start class ================= */
  {
    ok(EC.cannotStartVerdict(3221225781) && EC.cannotStartVerdict(3221225781).hex === '0xC0000135',
      'W1: 3221225781 verdicts as 0xC0000135 STATUS_DLL_NOT_FOUND');
    ok(EC.cannotStartVerdict(0) === null && EC.cannotStartVerdict(1) === null && EC.cannotStartVerdict(null) === null,
      'W1: ordinary exit codes are NOT cannot-start verdicts');
    const e = EC.cannotStartError('The Aether engine binary', 3221225781);
    ok(e.cannotStart === true && /could not start on this machine/.test(e.message) && /not a network problem/.test(e.message),
      'W1: the cannot-start error names the machine, never the network');
    ok(EC.cannotStartFromMessage(new Error('process exited during start (code 3221225781)')) !== null,
      'W1: a cannot-start code buried in a wait error is recognised');
    ok(EC.cannotStartFromMessage(new Error('process exited during start (code 1)')) === null,
      'W1: an ordinary buried code is not misread');
  }
  {
    /* The register ladder aborts on the FIRST cannot-start. */
    resetS();
    S.procState = { running: false, exitCode: 3221225781 };
    const face = CTRLS.emberwarp;
    face.cfg = { ...EC.ENGINE_CFG.aether };
    face._aetherGen = face._gen.capture(); // production sets this in start()
    let thrown = null;
    try { await face._aetherRegisterLadder('C:\\ud\\aether-ralysnd', '\\', 'C:\\app\\aether\\aether.exe', 'net'); }
    catch (err) { thrown = err; }
    const starts = S.svcCalls.filter(c => c[0] === 'proc.start' && c[1].name === 'aether-register').length;
    ok(!!thrown && thrown.cannotStart === true, 'W1: the register ladder throws the cannot-start error', thrown && thrown.message);
    ok(starts === 1, 'W1: the ladder burned exactly ONE rung before aborting', 'starts=' + starts);
    ok(S.shellLogs.some(l => /could not start/.test(l)), 'W1: the abort is logged as a cannot-start, not a network failure');
  }
  {
    /* The dep audit on fixtures: a SYNTHETIC minimal PE32+
     * whose import table names libstdc++-6.dll — the exact
     * 2051 conviction shape, built byte-by-byte so the fixture
     * is identical on every machine (the first CI run failed
     * on a fixture that pointed at a local scan-tree path). */
    const synthPe = (dllNames) => {
      const sectionRva = 0x1000, sectionRaw = 0x200;
      const names = dllNames.map(n => Buffer.from(n + '\0', 'ascii'));
      let nameOff = (dllNames.length + 1) * 20; // descriptors first, names after
      const nameRvas = names.map(b => { const r = sectionRva + nameOff; nameOff += b.length; return r; });
      const secSize = nameOff;
      const buf = Buffer.alloc(sectionRaw + secSize);
      buf.write('MZ', 0, 'ascii');
      buf.writeUInt32LE(0x80, 0x3C);
      buf.write('PE\0\0', 0x80, 'ascii');
      buf.writeUInt16LE(0x8664, 0x84);          // machine x86-64
      buf.writeUInt16LE(1, 0x86);               // one section
      buf.writeUInt16LE(0xF0, 0x94);            // sizeof optional header (PE32+)
      const opt = 0x98;
      buf.writeUInt16LE(0x20B, opt);            // PE32+
      buf.writeUInt32LE(sectionRva, opt + 120); // import dir RVA (dd[1] at opt+112+8)
      buf.writeUInt32LE(dllNames.length * 20 + 20, opt + 124);
      const sec = opt + 0xF0;
      buf.writeUInt32LE(secSize, sec + 8);      // virtual size
      buf.writeUInt32LE(sectionRva, sec + 12);  // virtual address
      buf.writeUInt32LE(secSize, sec + 16);     // raw size
      buf.writeUInt32LE(sectionRaw, sec + 20);  // raw ptr
      names.forEach((b, i) => {
        buf.writeUInt32LE(nameRvas[i], sectionRaw + i * 20 + 12); // descriptor name RVA
        b.copy(buf, sectionRaw + (nameRvas[i] - sectionRva));
      });
      return buf;
    };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dep2052-'));
    const sub = path.join(dir, 'aether');
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub, 'aether.exe'), synthPe(['KERNEL32.dll', 'libstdc++-6.dll']));
    const before = auditTree(dir);
    ok(before.violations.some(v => /libstdc\+\+-6\.dll/.test(v.dll || '')),
      'W1: dep audit convicts a tree whose aether.exe lacks libstdc++-6.dll', JSON.stringify(before.violations).slice(0, 200));
    ok(!before.violations.some(v => /KERNEL32/.test(v.dll || '')),
      'W1: dep audit never convicts a Windows system DLL import');
    for (const dll of ['libstdc++-6.dll', 'libgcc_s_seh-1.dll', 'libwinpthread-1.dll']) {
      fs.writeFileSync(path.join(sub, dll), synthPe(['KERNEL32.dll']));
    }
    const after = auditTree(dir);
    ok(!after.violations.some(v => /libstdc/.test(v.dll || '')),
      'W1: dep audit passes the aether folder once the runtime ships beside the exe');
    fs.writeFileSync(path.join(sub, 'broken.exe'), 'not a PE');
    const broken = auditTree(dir);
    ok(broken.violations.some(v => /unparseable PE/.test(v.error || '')),
      'W1: dep audit flags an unparseable shipped binary instead of passing it silently');
    fs.rmSync(dir, { recursive: true, force: true });
    ok(/depaudit2052\.cjs/.test(buildSrc) && /dep-audit FAILED/.test(buildSrc),
      'W1: the build script runs the dep audit BLOCKING against the staged tree');
    ok(/libstdc\+\+-6\.dll/.test(fetchSrc) && /vcruntime140\.dll/.test(fetchSrc),
      'W1: the fetch script bundles the aether mingw runtime + the wstunnel VC runtime');
  }

  /* ================= W1b — endpoint scan ================= */
  {
    ok(JSON.stringify(EC.AETHER_SCAN_MODES) === JSON.stringify(['turbo', 'balanced', 'thorough', 'stealth', 'ironclad']),
      'W1b: the scan modes are src2\'s five, in order');
    ok(EC.aetherCandidateFromLine('[prober] candidate ok 162.159.198.1:443 (rtt 41ms)') === '162.159.198.1:443',
      'W1b: a candidate-ok line yields its host:port');
    ok(EC.aetherCandidateFromLine('some other line') === null, 'W1b: non-candidate lines yield nothing');
    resetS();
    const face = CTRLS.emberwarp;
    ok((await face.aetherScanMode()) === 'turbo', 'W1b: the default scan mode is turbo (src2\'s default)');
    S.store.set('aetherScanMode', 'thorough');
    ok((await face.aetherScanMode()) === 'thorough', 'W1b: the persisted scan mode is honoured');
    S.store.set('aetherScanMode', 'bogus');
    ok((await face.aetherScanMode()) === 'turbo', 'W1b: an unknown persisted mode falls back to turbo');
    /* The rung env carries the mode + the pin discipline. */
    face._aetherPeer = null;
    const env1 = await face._aetherRungEnv('C:\\d', '\\', 'thorough', EC.MASQUE_RUNGS[0], null);
    ok(env1.AETHER_SCAN === 'thorough' && env1.AETHER_QUICK_RECONNECT === '1' && !('AETHER_PEER' in env1),
      'W1b: unpinned rung env — AETHER_SCAN from the mode, quick-reconnect on, no peer');
    face._aetherPeer = '162.159.198.1:443';
    const env2 = await face._aetherRungEnv('C:\\d', '\\', 'turbo', EC.MASQUE_RUNGS[0], null);
    ok(env2.AETHER_PEER === '162.159.198.1:443' && env2.AETHER_WG_PEER === '162.159.198.1:443' && env2.AETHER_QUICK_RECONNECT === '0',
      'W1b: pinned rung env — AETHER_PEER + AETHER_WG_PEER set, quick-reconnect off (src2 buildEnv verbatim)');
    face._aetherPeer = null;
    /* Candidates collect through onOutput. */
    face.cfg = { ...EC.ENGINE_CFG.aether };
    face.aetherCandidates = new Set();
    EC.engineState.set('emberwarp', 'Connecting');
    face.onOutput('candidate ok 162.159.198.1:443');
    face.onOutput('candidate ok 162.159.192.1:2408');
    face.onOutput('candidate ok 162.159.198.1:443');
    ok(face.aetherCandidates.size === 2 && face.aetherCandidates.has('162.159.192.1:2408'),
      'W1b: candidate-ok lines collect (deduped) into the reachable set');
    EC.engineState.set('emberwarp', 'Idle');
    /* scanEndpoints refuses while running. */
    face.running = true;
    let refused = null;
    try { await face.scanEndpoints(); } catch (e) { refused = e; }
    ok(!!refused && /disconnect before scanning/.test(refused.message), 'W1b: scanEndpoints refuses while connected (src2\'s rule)');
    face.running = false;
    /* REGRESSION LOCK (CI leg xiii, run 46696324510): on a
     * FRESH face (_aetherGen never set by _startImpl) the scan
     * died "connect cancelled" in milliseconds — the register
     * ladder's stale(_aetherGen) check read the unset gen as
     * superseded, and nothing persisted. The scan must claim
     * its own generation (bump + _aetherGen) before the ladder,
     * and a failed scan must persist its outcome. */
    {
      face._aetherGen = null;
      const keepValid = face._aetherIdentityValid, keepLadder = face._aetherRegisterLadder,
        keepRung = face._aetherBringUpRung, keepKey = face._aetherNetworkKey;
      let ladderSawLiveGen = null;
      face._aetherIdentityValid = async () => false;
      face._aetherRegisterLadder = async () => { ladderSawLiveGen = !face._gen.stale(face._aetherGen); return true; };
      face._aetherBringUpRung = async () => ({ error: 'no route on this stub' });
      face._aetherNetworkKey = async () => 'stubnet';
      let scanErr = null;
      try { await face.scanEndpoints(); } catch (e) { scanErr = e; }
      face._aetherIdentityValid = keepValid; face._aetherRegisterLadder = keepLadder;
      face._aetherBringUpRung = keepRung; face._aetherNetworkKey = keepKey;
      ok(ladderSawLiveGen === true, 'W1b: scanEndpoints claims a LIVE generation before the register ladder (leg xiii regression)');
      ok(!!scanErr && /endpoint scan found no working endpoint/.test(scanErr.message) && !/cancelled/.test(scanErr.message),
        'W1b: a failed scan rejects with the scan verdict, never "cancelled"');
      const rec = S.store.get('aetherLastScan');
      ok(!!rec && rec.failed, 'W1b: a failed scan persists its outcome (never a silent static fallback)');
    }
  }

  /* ================= W2 — Lantern timing regression ================= */
  {
    resetS();
    const lan = CTRLS.lantern;
    lan.pollPauseMs = 20; lan.connectBudgetMs = 4000; lan.daemonRunning = false;
    let failedAt = 0;
    const watcher = setInterval(() => {
      if (EC.engineState.get('lantern') === 'Failed' && !failedAt) failedAt = Date.now();
    }, 5);
    const t0 = Date.now();
    const res = await lan.connect();
    clearInterval(watcher);
    ok(res && res.ok === true && EC.engineState.get('lantern') === 'Connected',
      'W2: owner timing (disconnected at +0.3 s, connect settles ok at +14 s) resolves CONNECTED, not failed');
    ok(failedAt === 0, 'W2: the word NEVER painted Failed while the connect call was in flight',
      'failedAt=' + (failedAt ? (failedAt - t0) + 'ms' : 'never'));
    /* Post-settle terminal words still fail honestly. */
    resetS();
    S.lanternStatusMode = 'always-disconnected'; S.lanternConnectDelayMs = 60;
    lan._connectFlight = null; lan.daemonRunning = true;
    let threw = null;
    try { await lan.connect(); } catch (e) { threw = e; }
    ok(!!threw && EC.engineState.get('lantern') === 'Failed',
      'W2: a daemon still reporting disconnected AFTER the call settles fails the connect');
    lan.pollPauseMs = 0; lan.connectBudgetMs = 0;
  }

  /* ================= W3 — WARP endpoint rotation ================= */
  {
    const prof = { deviceId: 'dev123456', endpoint: '162.159.198.2:2408' };
    const cands = EC.warpEndpointCandidates(prof, null);
    ok(cands[0] === '162.159.198.2:2408', 'W3: the registered endpoint is dialled first');
    ok(cands[1] === '162.159.198.1:443', 'W3: the MLM-proven reachable edge (162.159.198.1:443) is the first fallback');
    ok(cands.length >= 4 && new Set(cands).size === cands.length, 'W3: candidates are deduped, at least 4 deep');
    const withPref = EC.warpEndpointCandidates(prof, '162.159.193.1:2408');
    ok(withPref[0] === '162.159.193.1:2408' && withPref[1] === '162.159.198.2:2408',
      'W3: a persisted winning preference leads the list, the registered endpoint second');

    resetS();
    const warp = CTRLS.warp;
    const tried = [];
    warp.wg = {
      running: false,
      start: async (conf) => {
        const m = /Endpoint\s*=\s*(\S+)/.exec(String(conf || ''));
        tried.push(m ? m[1] : '?');
        if (tried.length === 1) { const e = new Error('proof failed'); e.proofFailed = true; throw e; }
      },
      stop: async () => {},
    };
    await warp._startWithEndpointRotation(prof, undefined);
    ok(tried.length === 2 && tried[0] === '162.159.198.2:2408' && tried[1] === '162.159.198.1:443',
      'W3: a proof failure rotates to the next endpoint on the SAME identity', JSON.stringify(tried));
    ok(S.store.get('warpEndpointPref') === '162.159.198.1:443', 'W3: the winning endpoint persists as the preference');
    ok(S.shellLogs.filter(l => /shell warp endpoint attempt/.test(l)).length >= 2,
      'W3: every endpoint attempt is logged with its endpoint');
    /* Non-proof failure: terminal on the first endpoint. */
    tried.length = 0;
    warp.wg.start = async () => { tried.push(1); throw new Error('wg.start refused'); };
    let term = null;
    try { await warp._startWithEndpointRotation(prof, undefined); } catch (e) { term = e; }
    ok(!!term && tried.length === 1, 'W3: a non-proof failure does NOT rotate (not an endpoint verdict)');
  }

  /* ================= W4 — proof-before-TUN + exclusivity ================= */
  {
    ok(/proofBeforeTun: true/.test(ctlSrc),
      'W4: the Psiphon ladder passes proofBeforeTun (source shape)');
    /* Re-pinned at the scalefix integration: the funnel's
     * connect-side guard is `!wasConnected` in the integrated
     * app.js (was `!c.running` in the pre-integration draft) —
     * same invariant: exclusivity runs on a connect only. */
    ok(/engine === 'psiphon' && !wasConnected/.test(appSrc) && /stopOtherConnectedEngines\('psiphon'\)/.test(appSrc),
      'W4: the funnel stops other engines before a Psiphon connect (exclusivity branch present)');
    ok(/One tunnel at a time/.test(appSrc) && /shell exclusivity: stopping/.test(appSrc),
      'W4: exclusivity stops are logged, never silent');
    /* Functional ordering on a bare ProcEngine: the svc stub
     * records call order; extraProof marks its own position. */
    const runOrder = async (proofBeforeTun) => {
      resetS();
      const pe = new EC.ProcEngine('testeng', { proc: 'testproc', folder: 'x', exe: 'x.exe', socksPort: 9999, verifySocks: true, args: [] });
      let tunSeenAtProof = null;
      await pe.start([], null, {
        proofBeforeTun,
        extraProof: async () => { tunSeenAtProof = S.svcCalls.some(c => c[0] === 'tun.start'); },
      });
      const tunIdx = S.svcCalls.findIndex(c => c[0] === 'tun.start');
      return { tunIdx, tunSeenAtProof, word: EC.engineState.get('testeng') };
    };
    const pf = await runOrder(true);
    ok(pf.tunIdx >= 0 && pf.tunSeenAtProof === false,
      'W4: with proofBeforeTun the extra proof COMPLETES before tun.start is issued', JSON.stringify(pf));
    const df = await runOrder(false);
    ok(df.tunIdx >= 0 && df.tunSeenAtProof === true,
      'W4: the default order is unchanged (TUN first, proof after)', JSON.stringify(df));
  }

  /* ================= W5 — Mozilla / UR logging trail ================= */
  {
    resetS();
    S.httpLocalImpl = async () => ({ status: 200, json: { state: { phase: 'off' } }, text: '' });
    const moz = CTRLS.mozilla;
    await moz.api('GET', '/api/status');
    ok(S.shellLogs.some(l => l === 'shell mozilla api GET /api/status -> 200'),
      'W5: a Mozilla api() call lands in service.log (method + path + status)', JSON.stringify(S.shellLogs));
    ok(!S.shellLogs.some(l => /x-local-token|local-api/i.test(l)), 'W5: the trail never carries the token');
    S.httpLocalImpl = async () => ({ status: 401, json: { error: 'dashboard login' }, text: '' });
    let e401 = null;
    try { await moz.api('POST', '/api/signin', { browser: true }); } catch (e) { e401 = e; }
    ok(!!e401 && S.shellLogs.some(l => /POST \/api\/signin -> 401/.test(l)),
      'W5: a failed sign-in call is logged with its status before the error surfaces');
    ok(/shell ur connect requested/.test(ctlSrc) && /shell ur connect refused/.test(ctlSrc) && /shell ur disconnect requested/.test(ctlSrc),
      'W5: UR connect/disconnect leave their trail in service.log (source shape)');
    ok(!/shell ur connect[^\n]*key/i.test(ctlSrc), 'W5: the UR trail never carries the account key');
  }

  /* ================= W6 — one button + fluid frame ================= */
  {
    for (const [name, html] of Object.entries(tpl)) {
      ok(!/ring ring-s|ring-s pill/.test(html), 'W6: template ' + name + ' carries NO ring connect control');
    }
    ok(!/querySelectorAll\('#app \.pill, #app \.round'\)/.test(appSrc),
      'W6: the pill/round connect wiring is removed from wireControls');
    ok(!/querySelectorAll\('\.pill'\)/.test(appSrc), 'W6: the pill paint loop is removed');
    ok(/id="route-connect"/.test(appSrc) && /routeBtn\.onclick = \(\) => toggleConnect/.test(appSrc),
      'W6: the ONE connect control is #route-connect, bound to toggleConnect');
    ok((appSrc.match(/toggleConnect\(engineOf/g) || []).length >= 1, 'W6: the bar button resolves the page engine like the ring did');
    const barstat = cssSrc.match(/\.barstat\{([^}]*)\}/);
    ok(!!barstat && /min-width:0/.test(barstat[1]), 'W6: .barstat can shrink (min-width:0) — the bar cannot overflow');
    ok(/\.cwrap \.cl \.b\{[^}]*text-overflow:ellipsis/.test(cssSrc), 'W6: the CONNECT value ellipsises inside the bar');
    ok(/\.krow \.t\{[^}]*min-width:0/.test(cssSrc), 'W6: krow labels can shrink inside the frame (min-width:0)');
    ok(/\.krow \.val\{[^}]*text-overflow:ellipsis/.test(cssSrc), 'W6: krow values ellipsis instead of pushing labels off-frame');
    ok(!/\.ring\.pill\s*\{/.test(cssSrc) && !/\.ring-s\s*\{/.test(cssSrc), 'W6: the ring CONNECT CSS rules are deleted, not hidden (the .ring marker halo for map pins is a different, non-control rule and stays)');
    ok(/\$BuildNumber = 2058/.test(buildSrc) || /BuildNumber = 2058/.test(buildSrc), 'W6/build: BuildNumber default is 2058 (BUILD 2058 re-pin — standard per-build bump)');
    const backdrop = fs.readFileSync(path.join(rendererDir, '..', 'assets', 'map_backdrop_home.webp'));
    const crypto = require('crypto');
    const md5 = crypto.createHash('md5').update(backdrop).digest('hex');
    ok(md5.startsWith('31e5cb9d') && backdrop.length > 10000,
      'W6: the backdrop is the APPROVED sample asset, byte-pinned (scalefix ruling — no deviation from the owner-approved asset)', 'md5=' + md5.slice(0, 8) + ' bytes=' + backdrop.length);
  }

  console.log('repair2052: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('repair2052 suite crashed: ' + (e && e.stack || e)); process.exit(1); });
