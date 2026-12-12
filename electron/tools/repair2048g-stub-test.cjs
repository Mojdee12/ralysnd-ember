'use strict';
/* Repair-2048G (BUILD 2048, effect-gap closing, workstream G1 —
 * ENGINE surfaces). Owner rule 2026-11-30 ~05:58: every control
 * must have a PROVEN real effect in executable tests; anything
 * that cannot work is surfaced by name.
 *
 * Dispositions this suite carries (enumeration row order):
 *  - Lantern DISCONNECT + systemProxy: closed by P2 — re-verified
 *    here against the current tree (locks: repair2048f F-8 /
 *    F-15e; the behavioural lantern disconnect verb is asserted
 *    below as G-LANTERN-DISCONNECT).
 *  - Mozilla CONNECT pill: fresh start earns Connected only via
 *    the proc/TUN proofs with the proven spawn shape (G-MOZ-*).
 *  - Mozilla Guardian Check (page krow + Settings row), dashboard
 *    Open: controller effect + wiring locks (G-MOZ-GUARDIAN-*,
 *    G-MOZ-DASHBOARD-*).
 *  - Mozilla "Sign out": FIXED in this workstream — the chipbtn
 *    was disabled with a PARTLY/STALE reason; it now drives the
 *    contract's account-delete (DELETE /api/accounts/{id}) via
 *    MozillaController.signOut (G-MOZ-SIGNOUT-*). RED before the
 *    fix: controllers.js had no accounts/signOut method and
 *    app.js wireChipbtns disabled the button with "Sign-out is
 *    not wired in this build…".
 *  - Lantern server cycle: connect(serverId) posts the pick to
 *    the daemon before /vpn/connect (G-LANTERN-*).
 *  - Kill-switch page copy (Lantern template): FIXED in this
 *    workstream — the copy claimed WFP/tunnel-holds-closed
 *    effects no consumer implements; it now states the toggle
 *    is not wired, matching its (true) disabled reason
 *    (G-KILLSWITCH-COPY).
 *
 * Loads the REAL renderer/controllers.js under a window stub
 * (the repair2048e/f shape) and source-locks app.js wiring.
 * BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * suite drives the REAL HTTP API server (shared
 * http-stub-host.cjs) with the fake core behind its
 * mozillaDashboard dep; svc verbs ride hostCall unchanged.
 * Run: node electron/tools/repair2048g-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const tplSrc = fs.readFileSync(path.join(rendererDir, 'templates.json'), 'utf8').replace(/\r\n/g, '\n');
/* BUILD 2060: the spawn shape lives in the driver now (main.js
 * constructs it; the renderer never spawns) — read it for the
 * G-MOZ-SPAWN-SHAPE re-pin below. */
const driverSrc = fs.readFileSync(path.join(__dirname, '..', 'host', 'mozilla-arman-driver.js'), 'utf8').replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
/* BUILD 2049: URL-aware probe responder — the D6 data
 * probe (generate_204 / 64 KiB download / echo upload / trace)
 * rides the same speedTest bridge in these fixtures; answer its
 * endpoint families with the shapes the probe judges whenever
 * the fixture's base fetch succeeds, and pass everything else
 * (incl. all failures) through untouched. */
function probeAware(opts, base) {
  if (!base || !base.ok) return base;
  const url = String((opts && opts.url) || '');
  if (/generate_204/.test(url)) return { ok: true, status: 204, bytes: 0, ms: 1 };
  if (/__down\?bytes=/.test(url)) return { ok: true, status: 200, bytes: 65536, ms: 1 };
  if (/\/(post)$/.test(url) || url.includes('/post')) return { ok: true, status: 200, bytes: 10, ms: 1, text: String((opts && opts.body) || '') };
  if (/cdn-cgi\/trace/.test(url)) return { ok: true, status: 200, bytes: 60, ms: 1, text: 'fl=1\nwarp=on\n' };
  return base;
}

function sliceOf(hay, from, to) {
  const a = hay.indexOf(from);
  if (a < 0) return '';
  const b = to ? hay.indexOf(to, a + from.length) : hay.length;
  return hay.slice(a, b < 0 ? hay.length : b);
}

/* ---------------- stub state ---------------- */
const S = {
  calls: [], httpCalls: [], secretSets: [],
  procRunning: {}, tunUp: true,
  fetchSocks: { ok: true, bytes: 1000, ms: 5 },
  lanternSelected: null, lanternDisconnected: false,
  mozAccounts: [{ id: 'acc1', email: 'a@example.com' }, { id: 'acc2', email: 'b@example.com' }],
  mozStatus: { state: { phase: 'on' }, active_account: { email: 'a@example.com' }, pass_expires_at: 1999999999,
    /* BUILD 2059: a named live upstream, so the traffic proof
     * returns on evidence instead of running its 45 s window
     * (accepting defaults true — see mozillaSessionEvidence). */
    proxy: { upstream: 'nl-01' } },
  mozStatusError: '',
  storeData: {},
};

async function svcImpl(method, params) {
  S.calls.push([method, params]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'proc.state': return { running: !!S.procRunning[params.name] };
    case 'proc.start':
      S.procRunning[params.name] = true;
      return { ok: true };
    case 'proc.stop': S.procRunning[params.name] = false; return { ok: true };
    case 'tun.state': return { state: S.tunUp ? 'up' : 'down' };
    case 'tun.start': return { ok: true };
    case 'tun.stop': return { ok: true };
    case 'lantern.state': return { running: true };
    case 'lantern.call': {
      const p = params.path;
      let body = {};
      if (p === '/servers') body = [{ id: 'srv-a', name: 'Alpha' }, { id: 'srv-b', name: 'Beta' }];
      else if (p === '/server/selected' && params.method === 'GET') body = { id: S.lanternSelected || 'srv-a' };
      else if (p === '/server/selected' && params.method === 'POST') { S.lanternSelected = params.body && params.body.id; body = { ok: true }; }
      /* BUILD 2049 (D-1): the radiance-TRUE shape — the status
       * answer is a bare JSON string driven by the fake's VPN
       * state, never an object. */
      else if (p === '/vpn/status') body = S.lanternVpnUp ? 'connected' : 'disconnected';
      else if (p === '/vpn/connect') { S.lanternVpnUp = true; body = { ok: true }; }
      else if (p === '/vpn/disconnect') { S.lanternDisconnected = true; S.lanternVpnUp = false; body = { ok: true }; }
      return { status: 200, body: JSON.stringify(body) };
    }
    default: return { ok: true };
  }
}

async function httpLocalImpl(method, p, body) {
  S.httpCalls.push([method, p, body]);
  const j = (status, json) => ({ status, json, text: '' });
  if (method === 'GET' && p === '/api/status') {
    if (S.mozStatusError) return j(500, { error: S.mozStatusError });
    return j(200, S.mozStatus);
  }
  if (method === 'GET' && p === '/api/accounts') return j(200, { accounts: S.mozAccounts });
  if (method === 'DELETE' && p.startsWith('/api/accounts/')) {
    const id = decodeURIComponent(p.slice('/api/accounts/'.length));
    S.mozAccounts = S.mozAccounts.filter(a => a.id !== id);
    return j(200, { ok: true });
  }
  if (method === 'POST' && p === '/api/power') return j(200, {});
  if (method === 'POST' && p === '/api/session/link') return j(200, { path: '/app/login/XYZ123', expires_in: 900 });
  return j(404, { error: 'unknown route ' + p });
}

let EC = null;
global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { tunMode: true },
};
let host = null;
async function startHost() {
  host = await startStubHost({
    hostCall: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    speedTest: async opts => probeAware(opts, S.fetchSocks),
    fetchText: (() => { let traceCalls = 0; return async (opts) => {
      const url = String((opts && opts.url) || '');
      if (/cdn-cgi\/trace/.test(url)) {
        traceCalls++;
        return { ok: true, text: 'ip=' + (traceCalls % 2 ? '198.51.100.10' : '203.0.113.20') + '\n' };
      }
      return { ok: true, text: 'x' };
    }; })(), /* H-6 trace-aware: baseline IP != exit IP */
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10820' }),
    mozillaRecordedListen: async () => null,
    mozillaDashboard: async (opts) => httpLocalImpl(opts.method, opts.path, opts.body),
  });
}

(async () => {
  await startHost();
/* BUILD 2060: the adapter needs window.MozillaArmanController —
 * load the arman module first (the sandboxed load the contract
 * suite uses), before controllers.js is eval'd. */
{ const armanMod = { exports: {} };
  new Function('module', 'exports', 'window', fs.readFileSync(path.join(rendererDir, 'mozilla-arman-controller.js'), 'utf8'))(armanMod, armanMod.exports, global.window);
  global.window.MozillaArmanController = armanMod.exports.MozillaArmanController; }
  eval(ctrlSrc);
  EC = global.window.EmberControllers;
  ok(!!EC && EC.controllers, 'controllers load under the stub');
  const word = e => EC.engineState.get(e);
  const svcCalls = m => S.calls.filter(c => c[0] === m);

  /* ================= P2 re-verification (closed-by-P2) ================= */
  const toggleSlice = sliceOf(appSrc, 'async function toggleConnect(engine)', '/* ---------- service bar');
  ok(toggleSlice.indexOf('wasConnected') >= 0 && toggleSlice.indexOf('wasConnected') < toggleSlice.indexOf("'Stopping' : 'Connecting'") &&
     /if \(wasConnected\) \{\s*await c\.disconnect\(\);[\s\S]{0,300}?await killSwitchUserDisconnected\(engine\);/.test(toggleSlice),
    'P2 re-verify: Lantern disconnect closed-by-P2 (repair2048f F-8 lock) — wasConnected captured before the pre-paint, branch uses it');
  ok(!appSrc.includes('systemProxy') && !ctrlSrc.includes('systemProxy'),
    'P2 re-verify: systemProxy closed-by-P2 (repair2048f F-15e lock) — no writer or default remains in app.js/controllers.js');

  /* ================= Mozilla CONNECT pill — fresh-start proof ================= */
  const moz = EC.controllers.mozilla;
  S.calls = []; S.procRunning = {};
  let mozErr = null;
  try { await moz.start([], null, {}); } catch (e) { mozErr = e; }
  const mozStart = svcCalls('proc.start').find(c => c[1] && c[1].name === 'mozilla');
  ok(!mozErr && moz.running === true && word('mozilla') === 'Connected',
    'G-MOZ-CONNECT: a fresh Mozilla start earns Connected through the ensure-core + traffic-proof proofs', mozErr && mozErr.message);
  /* BUILD 2060: the renderer issues NO proc.start for mozilla —
   * the driver owns the spawn (main.js), reached through the
   * ensure-core route. The spawn shape is pinned on the driver
   * source below, not on a renderer proc call. */
  ok(!mozStart && /\[...MOZILLA_ARMAN\.coreArgv, this\.dataDir\]/.test(driverSrc) &&
     /coreArgv:\s*Object\.freeze\(\['-app',\s*'-data-dir'\]\)/.test(driverSrc) &&
     /stdio:\s*\['pipe',\s*'ignore',\s*'pipe'\]/.test(driverSrc),
    'G-MOZ-SPAWN-SHAPE: the driver spawns the core as -app -data-dir <prepared dir> with a real stdin pipe (the parent-death leash), and the renderer issues no proc.start for mozilla',
    JSON.stringify(mozStart && mozStart[1]));
  ok(svcCalls('tun.start').some(c => c[1] && c[1].name === 'mozilla'),
    'G-MOZ-CONNECT: TUN mode raises the bridge for the Mozilla session');
  S.calls = [];
  await moz.stop();
  /* BUILD 2060 (D-I4): the core STAYS RUNNING across disconnects
   * (arman semantics) — a user stop issues NO proc.stop for
   * mozilla at all; it stops the TUN bridge and switches the
   * proxy off (setOn(false) → POST /api/power). The 2056 L2
   * stdin-close lock is retired with the renderer-side spawn. */
  const stopIdx = S.calls.findIndex(c => c[0] === 'proc.stop' && c[1] && c[1].name === 'mozilla');
  const tunStopIdx = S.calls.findIndex(c => c[0] === 'tun.stop');
  ok(stopIdx === -1 && tunStopIdx >= 0 && moz.running === false && word('mozilla') === 'Idle',
    'G-MOZ-STOP: stop raises no proc.stop for mozilla (the core stays running, D-I4) — it stops the TUN bridge and switches the proxy off');

  /* ================= Mozilla Guardian Check (page krow + Settings row) ================= */
  S.mozStatusError = '';
  const gst = await moz.guardianStatus();
  ok(!!gst && gst.active_account && gst.active_account.email === 'a@example.com' &&
     S.httpCalls.some(c => c[0] === 'GET' && c[1] === '/api/status'),
    'G-MOZ-GUARDIAN: guardianStatus drives GET /api/status and returns the core words verbatim');
  S.mozStatusError = 'core exploded';
  let gErr = null;
  try { await moz.guardianStatus(); } catch (e) { gErr = e; }
  ok(!!gErr && /core exploded/.test(gErr.message),
    'G-MOZ-GUARDIAN-ERROR: a core error surfaces verbatim, never a generic failure', gErr && gErr.message);
  S.mozStatusError = '';
  const krowSlice = sliceOf(appSrc, 'function wireKrows()', '/* ---------- window controls');
  ok(/guardian pass/i.test(krowSlice) && /CTRLS\.mozilla\.guardianStatus\(\)/.test(krowSlice) && /guardianStatusText\(st\)/.test(krowSlice),
    'G-MOZ-GUARDIAN-KROW: the page Guardian Check krow paints guardianStatusText(core status)');
  ok(/act === 'guardianStatus'\) go\(\(\) => refreshGuardianRow\(val, row\)\)/.test(appSrc) &&
     /const st = await CTRLS\.mozilla\.guardianStatus\(\)/.test(sliceOf(appSrc, 'async function refreshGuardianRow', '/* Mozilla sign-in')),
    'G-MOZ-GUARDIAN-SETTINGS: the Settings Guardian row runs refreshGuardianRow -> CTRLS.mozilla.guardianStatus()');

  /* ================= Mozilla dashboard Open (diagnostics) ================= */
  const link = await moz.sessionLink();
  ok(link === 'http://127.0.0.1:10820/app/login/XYZ123' &&
     S.httpCalls.some(c => c[0] === 'POST' && c[1] === '/api/session/link'),
    'G-MOZ-DASHBOARD-LINK: sessionLink drives POST /api/session/link and returns base + one-shot path', link);
  const dashFn = sliceOf(appSrc, 'async function mozillaDashboardLink()', 'async function mozillaSignOut()');
  ok(/ensureCoreRunning\(\)/.test(dashFn) && /sessionLink\(\)/.test(dashFn) && /openExternalUrl\(url\)/.test(dashFn) &&
     /if \(!opened\) throw/.test(dashFn) && /diagnostics/.test(dashFn),
    'G-MOZ-DASHBOARD-OPEN: the Settings Open row ensures the core, opens the session link externally, and a refused open throws');

  /* ================= Mozilla Sign out — FIXED (was PARTLY/STALE disabled) ================= */
  S.mozAccounts = [{ id: 'acc1', email: 'a@example.com' }, { id: 'acc2', email: 'b@example.com' }];
  S.httpCalls = [];
  const removed = await moz.signOut();
  const delCalls = S.httpCalls.filter(c => c[0] === 'DELETE');
  ok(removed === 2 && delCalls.length === 2 && delCalls[0][1] === '/api/accounts/acc1' && delCalls[1][1] === '/api/accounts/acc2' &&
     S.mozAccounts.length === 0,
    'G-MOZ-SIGNOUT: signOut DELETEs every account on the core (contract account-delete = sign-out)', JSON.stringify(delCalls));
  let soErr = null;
  try { await moz.signOut(); } catch (e) { soErr = e; }
  ok(!!soErr && /No Mozilla account is signed in/.test(soErr.message),
    'G-MOZ-SIGNOUT-EMPTY: with no account on the core, sign-out fails honestly instead of painting success', soErr && soErr.message);
  const chipSlice = sliceOf(appSrc, 'function wireChipbtns()', '/* ---------- chevron rows');
  ok(/\/sign out\/i\.test\(label\)\) \{\s*go\(mozillaAction\(mozillaSignOut\)\)/.test(chipSlice) &&
     !appSrc.includes('Sign-out is not wired'),
    'G-MOZ-SIGNOUT-WIRED: the Sign out chipbtn runs mozillaSignOut; the stale disabled reason is gone from app.js');
  ok(/fr\.innerHTML = '<span class="chipbtn o">Sign in<\/span><span class="chipbtn">Prepare now<\/span><span class="chipbtn">Sign out<\/span>'/.test(appSrc),
    'G-MOZ-SIGNOUT-PAINTED: paintMozillaAccount keeps a live Sign out chipbtn in the account card footrow');
  const soFn = sliceOf(appSrc, 'async function mozillaSignOut()', 'async function mozillaPrepare()');
  ok(/CTRLS\.mozilla\.signOut\(\)/.test(soFn) && /paintMozillaAccount\(\)/.test(soFn) && /paintMozillaLocations\(\)/.test(soFn),
    'G-MOZ-SIGNOUT-EFFECT: mozillaSignOut drives CTRLS.mozilla.signOut() then repaints account + locations from the core');

  /* ================= Lantern server cycle + connect/disconnect verbs ================= */
  const lan = EC.controllers.lantern;
  const serverList = await lan.servers();
  ok(Array.isArray(serverList) && serverList.length === 2 && serverList[1].id === 'srv-b',
    'G-LANTERN-SERVERS: servers() returns the daemon list via lantern.call GET /servers');
  S.calls = []; S.lanternSelected = null;
  await lan.connect('srv-b');
  const lanVerbs = S.calls.filter(c => c[0] === 'lantern.call').map(c => c[1].method + ' ' + c[1].path);
  /* BUILD 2065 F5 re-pin: F2b added an ENTRY /vpn/status read
   * between the server pick and /vpn/connect (already-connected
   * mode C: no direct baseline read through a live tunnel), so
   * the verb order is selected -> entry status -> connect ->
   * poll status. The pick still lands BEFORE /vpn/connect. */
  ok(JSON.stringify(lanVerbs) === '["POST /server/selected","GET /vpn/status","POST /vpn/connect","GET /vpn/status"]' &&
     S.lanternSelected === 'srv-b' && word('lantern') === 'Connected',
    'G-LANTERN-CYCLE-CONNECT: connect(serverId) posts the picked server BEFORE /vpn/connect, reads entry status (2065 F2b mode C), and takes the word from /vpn/status', JSON.stringify(lanVerbs));
  await lan.disconnect();
  ok(S.lanternDisconnected === true && word('lantern') === 'Idle',
    'G-LANTERN-DISCONNECT: disconnect drives lantern.call POST /vpn/disconnect and idles the word');
  let lanErr = null;
  try { await lan.addPrivateServer(); } catch (e) { lanErr = e; }
  ok(!!lanErr && /allow-list/.test(lanErr.message),
    'G-LANTERN-ALLOWLIST: addPrivateServer refuses with the allow-list reason its disabled rows state', lanErr && lanErr.message);
  const lanCyc = sliceOf(appSrc, 'async function cycleLanternServer', 'function wireChipbtns()');
  /* BUILD 2067 ADV2-2 re-pin (stronger): the pick posts
   * through the settlement-tracked selectServer door,
   * never a direct untracked call('POST', ...). */
  ok(/CTRLS\.lantern\.servers\(\)/.test(lanCyc) &&
     /CTRLS\.lantern\.selectServer\(next\.id \|\| next\.serverId\)/.test(lanCyc) &&
     !/\.call\('POST'/.test(lanCyc),
    'G-LANTERN-CYCLE-WIRING: cycleLanternServer (page krow + Settings row) cycles the daemon list and posts the pick via tracked selectServer');

  /* ================= Engine-page wiring locks (chipbtns / krows / faces) ================= */
  ok(/currentScreen === 'v2ray' && \/subscriptions\/i\.test\(nm\)\) go\(\(\) => \{ location\.hash = '#\/servers'; \}\)/.test(krowSlice) &&
     /currentScreen === 'v2ray' && \/\(routing\|dns\)\/i\.test\(nm\)\) go\(\(\) => \{ location\.hash = '#\/settings'; \}\)/.test(krowSlice),
    'G-V2RAY-KROWS: Subscriptions -> Servers; Routing/DNS -> Settings');
  /* BUILD 2054 update: the Mozilla krow stub this assertion
   * once locked in ('Not wired in this build…') was the F1
   * convicted defect — the owner's dead locations panel. It is
   * DELETED in 2054 (the panel's controls are wired and carry
   * data-ember-wired; repair2054-mozilla-stub-test locks the
   * new truth). The lantern honest disable remains. */
  ok(!/currentScreen === 'mozilla'\) disableWithReason\(val, 'Not wired in this build/.test(krowSlice) &&
     /currentScreen === 'lantern'\) \{\s*disableWithReason\(btn, 'Private servers are not in the host Lantern API allow-list yet\.'\)/.test(chipSlice),
    'G-DISABLED-REASONS-TRUE: the remaining engine-page disabled rows state reasons this tree makes true (allow-list); the Mozilla stub disable is gone (BUILD 2054 F1)');
  ok(appSrc.includes("[...document.querySelectorAll('.emlink')][0]") && /em\.onclick = \(\) => toggleConnect\(engineOf\(currentScreen\)\)/.test(appSrc),
    'G-HOME-EMERGENCY-LINK: the Home emergency link drives toggleConnect for the selected engine');
  ok(!/document\.querySelectorAll\('#app \.pill, #app \.round'\)/.test(appSrc) &&
     /routeBtn\.onclick = \(\) => toggleConnect\(engineOf\(currentScreen\)/.test(appSrc),
    'G-PILL-WIRING (2051 scalefix re-pin, owner order 2026-12-01): the pill/round wiring is GONE; the card button (#route-connect) is the only connect control and drives toggleConnect');

  ok(/act === 'servers'\) go\(\(\) => \{ location\.hash = '#\/servers'; \}\)/.test(appSrc),
    'G-SETTINGS-ENGINE-NAV: the engine-section Servers val navigates to its real page');

  /* ================= Kill-switch template copy — FIXED =================
   * BUILD 2055 flip: the kill switch IS wired now (service-held
   * persistent WFP rules; repair2055-killswitch-stub-test locks
   * the driver). The lock's purpose is unchanged — the copy must
   * state the TRUE coverage — so the expectation flips: the lantern
   * page carries the wired copy naming the covered engines, none
   * may still claim "Not wired on Windows yet", and the old
   * forbidden overclaim phrases stay banned. */
  const tpl = JSON.parse(tplSrc);
  let ksBad = [], ksStale = [], ksWired = 0;
  for (const page of ['lantern']) {
    const s = tpl[page] || '';
    if (/WFP rules hold the line|holds closed instead of leaking/.test(s)) ksBad.push(page);
    if (/Kill switch<\/div><div class="ds">Not wired on Windows yet/.test(s)) ksStale.push(page);
    if (/Kill switch<\/div><div class="ds">Block traffic if the tunnel drops — guards V2Ray, Mozilla and Lantern sessions\./.test(s)) ksWired++;
  }
  ok(ksBad.length === 0 && ksStale.length === 0 && ksWired === 1,
    'G-KILLSWITCH-COPY (2055): the lantern page states the wired kill switch with its true coverage (V2Ray + Mozilla + Lantern, H-3); no stale "not wired" claim, no overclaim phrases',
    'bad=' + ksBad.join(',') + ' stale=' + ksStale.join(',') + ' wired=' + ksWired);

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
