'use strict';
/* BUILD 2052 — the repair locks (W1, W2, W4, W5, W6).
 * BUILD 2059: W1's cannot-start verdicts + register ladder,
 * W1b's endpoint scan and W3's WARP rotation died with the
 * aether/EmberWarp cut; W4's Psiphon source pins and W5's UR
 * trail died with those engines. What remains:
 *
 *   W1  the dep audit convicts a fixture tree missing a
 *       runtime DLL and passes it once the DLL ships beside
 *       the exe (fixture re-pointed aether -> xray).
 *   W2  Lantern timing regression, the owner's exact shape:
 *       status answers "disconnected" at +0.3 s while the
 *       connect call settles ok later ⇒ NO failed resolution
 *       before the settle; the verdict comes from polls after
 *       it. Post-settle "disconnected" still fails honestly.
 *   W4  proof-before-TUN ordering in ProcEngine (extraProof
 *       completes before tun.start is issued); the default
 *       order is unchanged for other engines. (The Psiphon
 *       exclusivity branch in app.js is gone with Psiphon.)
 *   W5  Mozilla api() leaves the service.log trail (method +
 *       path + status, no token).
 *   W6  ONE connect button: no .ring.pill in any template, no
 *       ring wiring/paint in app.js, #route-connect bound in
 *       wireControls; fluid bar/row CSS (min-width:0 +
 *       ellipsis); the backdrop is the APPROVED sample asset,
 *       byte-pinned (scalefix ruling: the shipped asset IS the
 *       route2 sample's — no deviation); build script
 *       carries the dep-audit gate + BuildNumber 2060.
 * Run: node electron/tools/repair2052-stub-test.cjs
 * BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * suite drives the REAL HTTP API server (shared
 * http-stub-host.cjs); svc verbs ride hostCall unchanged, the
 * Lantern data-dir verb is the prepareLanternData dep, and
 * the mutable Mozilla dashboard fake is the mozillaDashboard
 * dep (S.httpLocalImpl, re-pointed per test). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');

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
};
let host = null;
async function startHost() {
  host = await startStubHost({
    hostCall: svcStub,
    meta: async () => ({ userData: 'C:\\ud' }),
    speedTest: async () => ({ ok: true, bytes: 1000, ms: 1 }),
    fetchText: (() => { let traceCalls = 0; return async (opts) => {
      const url = String((opts && opts.url) || '');
      if (/cdn-cgi\/trace/.test(url)) {
        traceCalls++;
        return { ok: true, text: 'ip=' + (traceCalls % 2 ? '198.51.100.10' : '203.0.113.20') + '\n' };
      }
      return { ok: true, text: 'x' };
    }; })(), /* H-6 trace-aware: baseline IP != exit IP */
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10820' }),
    prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ld' }),
    mozillaDashboard: async (opts) => (S.httpLocalImpl
      ? S.httpLocalImpl(opts.method, opts.path, opts.body, opts.timeoutMs)
      : { status: 200, json: {}, text: '' }),
    storeGet: async (k) => (S.store.has(k) ? S.store.get(k) : null),
    storeSet: async (k, v) => { S.store.set(k, v); },
  });
}
let EC = null, CTRLS = null;

(async () => {
  await startHost();
  eval(ctlSrc);
  EC = global.window.EmberControllers;
  CTRLS = EC.controllers;
  ok(!!EC && !!CTRLS, 'harness: controllers load');

  /* ================= W1 — dep audit (kept) ================= */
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
    const sub = path.join(dir, 'xray');
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub, 'xray.exe'), synthPe(['KERNEL32.dll', 'libstdc++-6.dll']));
    const before = auditTree(dir);
    ok(before.violations.some(v => /libstdc\+\+-6\.dll/.test(v.dll || '')),
      'W1: dep audit convicts a tree whose xray.exe lacks libstdc++-6.dll', JSON.stringify(before.violations).slice(0, 200));
    ok(!before.violations.some(v => /KERNEL32/.test(v.dll || '')),
      'W1: dep audit never convicts a Windows system DLL import');
    for (const dll of ['libstdc++-6.dll', 'libgcc_s_seh-1.dll', 'libwinpthread-1.dll']) {
      fs.writeFileSync(path.join(sub, dll), synthPe(['KERNEL32.dll']));
    }
    const after = auditTree(dir);
    ok(!after.violations.some(v => /libstdc/.test(v.dll || '')),
      'W1: dep audit passes the xray folder once the runtime ships beside the exe');
    fs.writeFileSync(path.join(sub, 'broken.exe'), 'not a PE');
    const broken = auditTree(dir);
    ok(broken.violations.some(v => /unparseable PE/.test(v.error || '')),
      'W1: dep audit flags an unparseable shipped binary instead of passing it silently');
    fs.rmSync(dir, { recursive: true, force: true });
    ok(/depaudit2052\.cjs/.test(buildSrc) && /dep-audit FAILED/.test(buildSrc),
      'W1: the build script runs the dep audit BLOCKING against the staged tree');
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

  /* ================= W4 — proof-before-TUN ordering ================= */
  {
    ok(/opts && opts\.proofBeforeTun && typeof opts\.extraProof/.test(ctlSrc),
      'W4: ProcEngine honours opts.proofBeforeTun (extra proof before TUN)');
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

  /* ================= W5 — Mozilla logging trail ================= */
  {
    resetS();
    S.httpLocalImpl = async () => ({ status: 200, json: { state: { phase: 'off' } }, text: '' });
    const moz = CTRLS.mozilla;
    await moz.api('GET', '/api/status');
    /* BUILD 2059: shellLogSvc is fire-and-forget — the log
     * POST lands after api() returns; let it arrive. */
    await sleep(150);
    ok(S.shellLogs.some(l => l === 'shell mozilla api GET /api/status -> 200'),
      'W5: a Mozilla api() call lands in service.log (method + path + status)', JSON.stringify(S.shellLogs));
    ok(!S.shellLogs.some(l => /x-local-token|local-api/i.test(l)), 'W5: the trail never carries the token');
    S.httpLocalImpl = async () => ({ status: 401, json: { error: 'dashboard login' }, text: '' });
    let e401 = null;
    try { await moz.api('POST', '/api/signin', { browser: true }); } catch (e) { e401 = e; }
    await sleep(150);
    ok(!!e401 && S.shellLogs.some(l => /POST \/api\/signin -> 401/.test(l)),
      'W5: a failed sign-in call is logged with its status before the error surfaces');
  }

  /* ================= W6 — one button + fluid frame ================= */
  {
    for (const [name, html] of Object.entries(tpl)) {
      ok(!/ring ring-s|ring-s pill/.test(html), 'W6: template ' + name + ' carries NO ring connect control');
    }
    ok(!/querySelectorAll\('#app \.pill, #app \.round'\)/.test(appSrc),
      'W6: the pill/round connect wiring is removed from wireControls');
    ok(!/querySelectorAll\('\.pill'\)/.test(appSrc), 'W6: the pill paint loop is removed');
    ok(/id="route-connect"/.test(Object.values(tpl).join(' ')) && /routeBtn\.onclick = \(\) => toggleConnect/.test(appSrc),
      'W6: the ONE connect control is #route-connect (in the templates), bound to toggleConnect (2060 re-pin: the id moved out of dockHTML into the templates)');
    ok((appSrc.match(/toggleConnect\(engineOf/g) || []).length >= 1, 'W6: the card button resolves the page engine like the ring did');
    const barstat = cssSrc.match(/\.stat\{([^}]*)\}/);
    ok(!!barstat && /min-width:0/.test(barstat[1]), 'W6: .stat can shrink (min-width:0) — the session stats cannot overflow (2060 re-pin: the retired .barstat is the win-fresh .stat)');
    ok(/#route-connect-sub\{[^}]*text-overflow:ellipsis/.test(cssSrc), 'W6: the CONNECT sub-line ellipsises inside the status panel (2060 re-pin: the floatcard is retired)');
    ok(/\.krow \.t\{[^}]*min-width:0/.test(cssSrc), 'W6: krow labels can shrink inside the frame (min-width:0)');
    ok(/\.krow \.val\{[^}]*text-overflow:ellipsis/.test(cssSrc), 'W6: krow values ellipsis instead of pushing labels off-frame');
    ok(!/\.ring\.pill\s*\{/.test(cssSrc) && !/\.ring-s\s*\{/.test(cssSrc), 'W6: the ring CONNECT CSS rules are deleted, not hidden (the .ring marker halo for map pins is a different, non-control rule and stays)');
    ok(/\$BuildNumber = 2063/.test(buildSrc) || /BuildNumber = 2063/.test(buildSrc), 'W6/build: BuildNumber default is 2063 (BUILD 2063 re-pin — standard per-build bump)');
    const backdrop = fs.readFileSync(path.join(rendererDir, '..', 'assets', 'map_backdrop_home.webp'));
    const crypto = require('crypto');
    const md5 = crypto.createHash('md5').update(backdrop).digest('hex');
    ok(md5.startsWith('31e5cb9d') && backdrop.length > 10000,
      'W6: the backdrop is the APPROVED sample asset, byte-pinned (scalefix ruling — no deviation from the owner-approved asset)', 'md5=' + md5.slice(0, 8) + ' bytes=' + backdrop.length);
  }

  console.log('repair2052: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('repair2052 suite crashed: ' + (e && e.stack || e)); process.exit(1); });
