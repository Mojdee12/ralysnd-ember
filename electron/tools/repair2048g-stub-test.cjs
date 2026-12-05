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
 *  - Psiphon CONNECT: executable end-to-end proof against the
 *    stub service — staged config (per-rung LimitTunnelProtocols,
 *    EstablishTunnelTimeoutSeconds 0), spawn args, Tunnels>=1
 *    notice + real-fetch gate earn Connected; a failing fetch
 *    never earns it (G-PSIPHON-*).
 *  - OpenVPN CONNECT: acceptance alone never claims running
 *    (G-OVPN-ACCEPTANCE-ALONE; the state-proof + adoption locks
 *    are repair2048f F-15c).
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
 *  - WARP CONNECT + endpoint cycle: the picked endpoint is proven
 *    to reach the built WireGuard profile handed to wg.start
 *    (G-WARP-*).
 *  - Lantern server cycle: connect(serverId) posts the pick to
 *    the daemon before /vpn/connect (G-LANTERN-*).
 *  - URnetwork: country chip -> ur.connect {country}; Best
 *    Available -> ur.connect without a country; Add account ->
 *    vault key name + label/id-only store record (G-UR-*).
 *  - WireGuard "All tunnels" + OpenVPN "ovpn:// link" chipbtns:
 *    FIXED in tree (navigate / paste-import) — wiring locks here
 *    (G-WG-ALLTUNNELS, G-OVPN-LINK).
 *  - Kill-switch page copy (WireGuard / EmberWarp / MASQUE /
 *    Lantern templates): FIXED in this workstream — the copy
 *    claimed WFP/tunnel-holds-closed effects no consumer
 *    implements; it now states the toggle is not wired, matching
 *    its (true) disabled reason (G-KILLSWITCH-COPY).
 *
 * Loads the REAL renderer/controllers.js under a window stub
 * (the repair2048e/f shape) and source-locks app.js wiring.
 * Run: node electron/tools/repair2048g-stub-test.cjs */
const fs = require('fs');
const path = require('path');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const tplSrc = fs.readFileSync(path.join(rendererDir, 'templates.json'), 'utf8').replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
/* BUILD 2049: URL-aware Aether-probe responder — the D6 data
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
const WARP_PROFILE = { privateKey: 'PK=', addressV4: '172.16.0.2', addressV6: 'fd01::2',
  peerPublicKey: 'PPK=', endpoint: 'engage.cloudflareclient.com:2408', awgJc: 5, awgJmin: 40, awgJmax: 70 };
const S = {
  calls: [], httpCalls: [], secretSets: [], stagedConfigs: [],
  procRunning: {}, tunUp: true,
  fetchSocks: { ok: true, bytes: 1000, ms: 5 },
  wgRunning: {}, wgStarts: [],
  warpRegisterCalls: 0,
  lanternSelected: null, lanternDisconnected: false,
  ovpnState: { state: 'connecting', connected: false },
  mozAccounts: [{ id: 'acc1', email: 'a@example.com' }, { id: 'acc2', email: 'b@example.com' }],
  mozStatus: { state: { phase: 'on' }, active_account: { email: 'a@example.com' }, pass_expires_at: 1999999999 },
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
      if (params.name === 'aether' && EC) {
        setTimeout(() => EC.controllers.emberwarp.onOutput('socks5 listening on 127.0.0.1:20810'), 30);
      }
      return { ok: true };
    case 'proc.stop': S.procRunning[params.name] = false; return { ok: true };
    case 'tun.state': return { state: S.tunUp ? 'up' : 'down' };
    case 'tun.start': return { ok: true };
    case 'tun.stop': return { ok: true };
    case 'wg.start': S.wgStarts.push(params); S.wgRunning[params.name] = true; return { ok: true };
    case 'wg.state': return { running: !!S.wgRunning[params.name], state: S.wgRunning[params.name] ? 'running' : 'stopped' };
    case 'wg.stop': S.wgRunning[params.name] = false; return { ok: true };
    case 'wg.probe':
      /* BUILD 2053 RE-PIN (W1): connect now earns its dial order
       * with a real handshake probe first. This fixture's probe
       * verifies NOBODY (empty winners) — the dial order is then
       * the KNOWN list with the unanswering engage:2408 filtered
       * out, so the first dial is 162.159.198.1:443 (the same
       * fixture shape the coordinator pinned in repair2049b). */
      return { ok: true, results: [] };
    case 'warp.register': S.warpRegisterCalls++; return { ...WARP_PROFILE };
    case 'warp.profile': return { ...WARP_PROFILE };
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
    case 'ovpn.start': return { ...S.ovpnState, state: 'starting' };
    case 'ovpn.state': return { ...S.ovpnState };
    case 'ovpn.stop': S.ovpnState = { state: 'idle', connected: false }; return { ok: true };
    case 'ur.connect': return { state: 'connecting', connected: false };
    case 'ur.disconnect': return { state: 'idle', connected: false };
    case 'ur.countries': return [{ id: 'DE', name: 'Germany' }, { id: 'NL', name: 'Netherlands' }];
    case 'ur.status': return { available: true, state: 'idle', connected: false };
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
  if (method === 'POST' && p === '/api/session/link') return j(200, { path: '/app/login/XYZ123', expires_in: 900 });
  return j(404, { error: 'unknown route ' + p });
}

let EC = null;
global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { tunMode: true, emberwarpEngine: 'aether' },
  ember: {
    call: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    store: { get: async k => (k in S.storeData ? S.storeData[k] : null), set: async (k, v) => { S.storeData[k] = v; } },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    speedTest: async opts => probeAware(opts, S.fetchSocks),
    fetchText: async () => ({ ok: true, text: 'x' }),
    prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' }),
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10820' }),
    mozillaRecordedListen: async () => null,
    stagePsiphon: async cfgText => { S.stagedConfigs.push(cfgText); return { ok: true, dataDir: 'C:\\ud\\psiphon', configPath: 'C:\\ud\\psiphon\\psiphon.config', serverListPath: 'C:\\ud\\psiphon\\server_entries.txt' }; },
    aetherIdentityExists: async () => true,
    writeEngineConfig: async name => 'C:\\ud\\engine-configs\\' + name,
    regionhopDefaults: async () => null,
    httpLocal: httpLocalImpl,
    openExternal: async () => true,
    secrets: { set: async (k, v) => { S.secretSets.push([k, v]); }, get: async () => null, has: async () => false },
    onEvent: () => {},
  },
};

(async () => {
  eval(ctrlSrc);
  EC = global.window.EmberControllers;
  ok(!!EC && EC.controllers, 'controllers load under the stub');
  const word = e => EC.engineState.get(e);
  const svcCalls = m => S.calls.filter(c => c[0] === m);

  /* ================= P2 re-verification (closed-by-P2) ================= */
  const toggleSlice = sliceOf(appSrc, 'async function toggleConnect(engine)', '/* ---------- service bar');
  ok(toggleSlice.indexOf('wasConnected') >= 0 && toggleSlice.indexOf('wasConnected') < toggleSlice.indexOf("'Stopping' : 'Connecting'") &&
     /if \(wasConnected\) await c\.disconnect\(\)/.test(toggleSlice),
    'P2 re-verify: Lantern disconnect closed-by-P2 (repair2048f F-8 lock) — wasConnected captured before the pre-paint, branch uses it');
  ok(!appSrc.includes('systemProxy') && !ctrlSrc.includes('systemProxy'),
    'P2 re-verify: systemProxy closed-by-P2 (repair2048f F-15e lock) — no writer or default remains in app.js/controllers.js');

  /* ================= Psiphon CONNECT — executable proof ================= */
  const psi = EC.controllers.psiphon;
  psi.ladderRungs = [{ name: 'g-rung', protocols: ['OSSH', 'FRONTED-MEEK-OSSH'], budgetMs: 20000 }];
  S.calls = []; S.stagedConfigs = []; S.fetchSocks = { ok: true, bytes: 1000, ms: 5 };
  setTimeout(() => psi.onOutput('{"noticeType":"Tunnels","data":{"count":1}}'), 2500);
  let psiErr = null;
  try { await psi.start([], null, { proxyMode: true }); } catch (e) { psiErr = e; }
  ok(!psiErr && psi.running === true && word('psiphon') === 'Connected',
    'G-PSIPHON-CONNECT: staged spawn + Tunnels>=1 notice + real fetch through the SOCKS earn Connected', psiErr && psiErr.message);
  const psiStart = svcCalls('proc.start').find(c => c[1] && c[1].name === 'psiphon');
  ok(!!psiStart && psiStart[1].args.includes('-config') && psiStart[1].args.includes('C:\\ud\\psiphon\\psiphon.config') &&
     psiStart[1].args.includes('-serverList') && psiStart[1].workDir === 'C:\\ud\\psiphon',
    'G-PSIPHON-SPAWN: the core is spawned with -config/-serverList from the staging bridge, never bare', JSON.stringify(psiStart && psiStart[1]));
  const staged = S.stagedConfigs.length ? JSON.parse(S.stagedConfigs[0]) : null;
  ok(!!staged && staged.EstablishTunnelTimeoutSeconds === 0 &&
     JSON.stringify(staged.LimitTunnelProtocols) === '["OSSH","FRONTED-MEEK-OSSH"]' &&
     staged.LocalSocksProxyPort === 10811,
    'G-PSIPHON-CONFIG: the staged rung config carries EstablishTunnelTimeoutSeconds 0 + the rung LimitTunnelProtocols + SOCKS 10811',
    JSON.stringify(staged && { t: staged.EstablishTunnelTimeoutSeconds, l: staged.LimitTunnelProtocols }));
  await psi.stop();
  // Failing fetch: tunnels report up, traffic does not prove -> no Connected, teardown.
  psi.ladderRungs = [{ name: 'g-rung-fail', protocols: null, budgetMs: 6500 }];
  S.calls = []; S.fetchSocks = { ok: false, error: 'fetch boom' };
  setTimeout(() => psi.onOutput('{"noticeType":"Tunnels","data":{"count":1}}'), 1200);
  psiErr = null;
  try { await psi.start([], null, { proxyMode: true }); } catch (e) { psiErr = e; }
  ok(!!psiErr && /real fetch|never succeeded/.test(psiErr.message) && psi.running === false && word('psiphon') !== 'Connected' &&
     svcCalls('proc.stop').some(c => c[1] && c[1].name === 'psiphon'),
    'G-PSIPHON-NO-PROOF-NO-CONNECT: Tunnels>=1 with a failing fetch fails honestly and tears the core down', psiErr && psiErr.message);
  psi.ladderRungs = null; S.fetchSocks = { ok: true, bytes: 1000, ms: 5 };
  EC.engineState.set('psiphon', 'Idle');

  /* ================= OpenVPN CONNECT — acceptance is not a session ================= */
  const ovpn = EC.controllers.openvpn;
  ovpn.running = false; ovpn.stateBudgetMs = 600; ovpn.statePollMs = 25;
  S.ovpnState = { state: 'connecting', connected: false };
  EC.engineState.set('openvpn', 'Idle');
  let ovErr = null;
  try { await ovpn.start({ id: 'px', configPath: 'C:\\x.ovpn' }); } catch (e) { ovErr = e; }
  ok(!ovErr && ovpn.running === false && word('openvpn') !== 'Connected',
    'G-OVPN-ACCEPTANCE-ALONE: ovpn.start acceptance with the session still connecting claims neither running nor Connected (state-proof locks: repair2048f F-15c)');
  ovpn.stateBudgetMs = 0; ovpn.statePollMs = 0;
  S.ovpnState = { state: 'idle', connected: false };

  /* ================= Mozilla CONNECT pill — fresh-start proof ================= */
  const moz = EC.controllers.mozilla;
  S.calls = []; S.procRunning = {};
  let mozErr = null;
  try { await moz.start([], null, {}); } catch (e) { mozErr = e; }
  const mozStart = svcCalls('proc.start').find(c => c[1] && c[1].name === 'mozilla');
  ok(!mozErr && moz.running === true && word('mozilla') === 'Connected',
    'G-MOZ-CONNECT: a fresh Mozilla start earns Connected through the proc-dwell + TUN-up proofs', mozErr && mozErr.message);
  ok(!!mozStart && JSON.stringify(mozStart[1].args) === '["-app","-data-dir","C:\\\\ud"]' && mozStart[1].stdin === true,
    'G-MOZ-SPAWN-SHAPE: the core spawns as -app -data-dir <prepared dir> with a real stdin pipe', JSON.stringify(mozStart && mozStart[1]));
  ok(svcCalls('tun.start').some(c => c[1] && c[1].name === 'mozilla'),
    'G-MOZ-CONNECT: TUN mode raises the bridge for the Mozilla session');
  S.calls = [];
  await moz.stop();
  const closeIdx = S.calls.findIndex(c => c[0] === 'proc.close-stdin');
  const stopIdx = S.calls.findIndex(c => c[0] === 'proc.stop');
  /* BUILD 2056 (adversarial round 2, L2) — SUPERSEDES the
   * 2048 "stop closes stdin first" lock: the renderer's
   * pre-close raced the host's WS-E2 exit-cause mark (a core
   * exiting on the pre-close landed before proc.stop's
   * _stopRec marked hostStopped → painted 'Failed' for a
   * user stop). The polite stdin close now happens host-side
   * inside proc.stop, after the mark — so the renderer stop
   * issues proc.stop with NO proc.close-stdin before it. */
  ok(closeIdx === -1 && stopIdx >= 0 && moz.running === false && word('mozilla') === 'Idle',
    'G-MOZ-STOP: stop issues proc.stop with NO renderer proc.close-stdin before it (BUILD 2056 L2 — the host closes stdin inside proc.stop, after its hostStopped mark)');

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
  ok(/ensureCoreRunning\(\)/.test(dashFn) && /sessionLink\(\)/.test(dashFn) && /openExternal\(url\)/.test(dashFn) &&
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

  /* ================= WARP connect + endpoint cycle ================= */
  const warp = EC.controllers.warp;
  S.storeData.warpProfile = { ...WARP_PROFILE }; S.warpRegisterCalls = 0; S.wgStarts = []; S.calls = [];
  EC.engineState.set('warp', 'Idle');
  await warp.connect();
  /* BUILD 2049 (Item 2, D3) SUPERSEDES the 2048 reuse lock:
   * connect goes through the service on EVERY connect — the
   * stored profile is a display cache only. Exactly one
   * register {force:false} (never a replace on the happy path). */
  ok(S.warpRegisterCalls === 1 && svcCalls('warp.register').length === 1 &&
     JSON.stringify(svcCalls('warp.register')[0][1]) === JSON.stringify({ force: false }),
    'G-WARP-REUSE→2049-D3: connect re-reads the identity through the service — exactly one warp.register {force:false}, no replace');
  /* BUILD 2053 RE-PIN (W1): the first dial is no longer the
   * registered engage:2408 blind — the fixture probe verified
   * nobody, so the probe-earned dial order drops the
   * unanswering engage and leads with the KNOWN list's first
   * endpoint, 162.159.198.1:443. The check's intent is
   * unchanged: wg.start receives the built profile (a dial-order
   * endpoint + the identity + AWG junk) and the fetch proof
   * earns Connected. */
  ok(S.wgStarts.length === 1 && S.wgStarts[0].name === 'warp' &&
     /Endpoint = 162\.159\.198\.1:443/.test(S.wgStarts[0].confText) &&
     /PrivateKey = PK=/.test(S.wgStarts[0].confText) && /Jc = 5/.test(S.wgStarts[0].confText) &&
     word('warp') === 'Connected',
    'G-WARP-CONNECT: wg.start receives the built profile (probe-earned endpoint + identity + AWG junk) and the fetch proof earns Connected',
    JSON.stringify(S.wgStarts[0] && S.wgStarts[0].confText));
  // Endpoint cycle (BUILD 2049 D3): the pick is the persisted
  // warpEndpointPref, applied to the service profile when the
  // tunnel conf is built — it must reach the NEXT connect.
  S.storeData.warpEndpointPref = '162.159.192.1:2408';
  /* BUILD 2053 RE-PIN (W1): under the probe-earned dial order a
   * persisted pick leads ONLY when it answered the latest probe
   * (or no probe ran) — so this leg's probe record is the fresh
   * one in which the pick IS a verified winner. The assertion
   * below is unchanged: the picked endpoint reaches the next
   * connect's profile. */
  S.storeData.warpProbeResults = { at: Date.now(), results: [{ endpoint: '162.159.192.1:2408', handshakeMs: 5 }] };
  await warp.disconnect();
  ok(word('warp') === 'Idle' && svcCalls('wg.stop').some(c => c[1] && c[1].name === 'warp'),
    'G-WARP-DISCONNECT: disconnect drives wg.stop for the warp tunnel');
  S.wgStarts = [];
  await warp.connect();
  ok(S.wgStarts.length === 1 && /Endpoint = 162\.159\.192\.1:2408/.test(S.wgStarts[0].confText),
    'G-WARP-ENDPOINT-REACHES-PROFILE: after the cycle, the next connect peers with the picked endpoint', JSON.stringify(S.wgStarts[0] && S.wgStarts[0].confText));
  await warp.disconnect();
  const cycSlice = sliceOf(appSrc, 'async function cycleWarpEndpoint()', 'async function cycleLanternServer');
  const cycListSlice = sliceOf(appSrc, 'async function warpEndpointCycleList', 'async function cycleWarpEndpoint()');
  /* BUILD 2053 RE-PIN (W1): the cycle list is no longer the
   * hardcoded WARP_ENDPOINTS trio in app.js — cycleWarpEndpoint
   * advances within warpEndpointCycleList(p): probe-verified
   * endpoints first, then WARP_KNOWN_ENDPOINTS (from the shared
   * wg-scan-candidates module). The D3 invariants are unchanged
   * and still asserted: the pick persists as warpEndpointPref
   * and the cached profile is never mutated. */
  ok(!/p\.endpoint = next/.test(cycSlice) && /window\.ember\.store\.set\('warpEndpointPref', next\)/.test(cycSlice) && /warpEndpointCycleList\(p\)/.test(cycSlice) &&
     /WARP_KNOWN_ENDPOINTS/.test(cycListSlice) && /warpProbeResults/.test(cycListSlice),
    'G-WARP-ENDPOINT-CYCLE: cycleWarpEndpoint advances within the W1 cycle list (probe-verified + WARP_KNOWN_ENDPOINTS) and persists the pick as warpEndpointPref (BUILD 2049 D3 — never mutates the cached profile)');
  ok(/warpConfigFromProfile\(profile\)/.test(ctrlSrc) && /'Endpoint = ' \+ \(p\.endpoint/.test(ctrlSrc),
    'G-WARP-ENDPOINT-BUILDER: warpConfigFromProfile emits the profile endpoint into the tunnel config');
  // No profile anywhere -> register exactly once, then connect.
  warp.profile = null; S.storeData = {}; S.warpRegisterCalls = 0; S.wgStarts = [];
  await warp.connect();
  ok(S.warpRegisterCalls === 1 && S.wgStarts.length === 1 && word('warp') === 'Connected',
    'G-WARP-REGISTER-ONCE: with no stored profile, connect registers exactly once and connects');
  await warp.disconnect();

  /* ================= Lantern server cycle + connect/disconnect verbs ================= */
  const lan = EC.controllers.lantern;
  const serverList = await lan.servers();
  ok(Array.isArray(serverList) && serverList.length === 2 && serverList[1].id === 'srv-b',
    'G-LANTERN-SERVERS: servers() returns the daemon list via lantern.call GET /servers');
  S.calls = []; S.lanternSelected = null;
  await lan.connect('srv-b');
  const lanVerbs = S.calls.filter(c => c[0] === 'lantern.call').map(c => c[1].method + ' ' + c[1].path);
  ok(JSON.stringify(lanVerbs) === '["POST /server/selected","POST /vpn/connect","GET /vpn/status"]' &&
     S.lanternSelected === 'srv-b' && word('lantern') === 'Connected',
    'G-LANTERN-CYCLE-CONNECT: connect(serverId) posts the picked server BEFORE /vpn/connect and takes the word from /vpn/status', JSON.stringify(lanVerbs));
  await lan.disconnect();
  ok(S.lanternDisconnected === true && word('lantern') === 'Idle',
    'G-LANTERN-DISCONNECT: disconnect drives lantern.call POST /vpn/disconnect and idles the word');
  let lanErr = null;
  try { await lan.addPrivateServer(); } catch (e) { lanErr = e; }
  ok(!!lanErr && /allow-list/.test(lanErr.message),
    'G-LANTERN-ALLOWLIST: addPrivateServer refuses with the allow-list reason its disabled rows state', lanErr && lanErr.message);
  const lanCyc = sliceOf(appSrc, 'async function cycleLanternServer', 'function wireChipbtns()');
  ok(/CTRLS\.lantern\.servers\(\)/.test(lanCyc) && /CTRLS\.lantern\.call\('POST', '\/server\/selected'/.test(lanCyc),
    'G-LANTERN-CYCLE-WIRING: cycleLanternServer (page krow + Settings row) cycles the daemon list and posts the pick');

  /* ================= URnetwork SDK rows ================= */
  const ur = EC.ur;
  S.calls = [];
  await ur.connect('urn_KEY', 'DE');
  const urConn = svcCalls('ur.connect');
  ok(urConn.length === 1 && urConn[0][1].apiKey === 'urn_KEY' && urConn[0][1].country === 'DE',
    'G-UR-COUNTRY-CONNECT: a country pick drives ur.connect {apiKey, country}', JSON.stringify(urConn));
  S.calls = [];
  await ur.connect('urn_KEY', '');
  ok(svcCalls('ur.connect').length === 1 && !('country' in svcCalls('ur.connect')[0][1]),
    'G-UR-BEST-AVAILABLE: Best Available drives ur.connect with the key and NO country');
  S.calls = [];
  await ur.disconnect();
  ok(svcCalls('ur.disconnect').length === 1, 'G-UR-DISCONNECT: the Disconnect button drives ur.disconnect');
  S.calls = [];
  const countries = await ur.countries('urn_KEY');
  ok(Array.isArray(countries) && countries.length === 2 && svcCalls('ur.countries')[0][1].apiKey === 'urn_KEY',
    'G-UR-COUNTRIES: countries(apiKey) drives ur.countries and returns the SDK list');
  const urSec = sliceOf(appSrc, 'async function wireUrEngineSection()', '/* ---------- URnetwork account form');
  ok(/UR\.connect\(key, cn\.id \|\| cn\.name\)/.test(urSec) && /UR\.connect\(key, ''\)/.test(urSec) && /UR\.disconnect\(\)/.test(urSec),
    'G-UR-WIRING: country chips, Best Available and Disconnect buttons call the ur.* verbs with those exact shapes');
  const urForm = sliceOf(appSrc, 'function wireUrForm()', 'function wireControls()');
  ok(/window\.ember\.secrets\.set\('urnetwork:' \+ id, key\)/.test(urForm) &&
     /store\.urnetworkAccounts = \[\.\.\.\(store\.urnetworkAccounts \|\| \[\]\), \{ id, label \}\]/.test(urForm) &&
     /window\.ember\.store\.set\('urnetworkAccounts', store\.urnetworkAccounts\)/.test(urForm),
    'G-UR-ADD-ACCOUNT: Add stores the key ONLY in the vault under urnetwork:<id>; the store record carries {id, label} alone');

  /* ================= Engine-page wiring locks (chipbtns / krows / faces) ================= */
  ok(/currentScreen === 'wireguard' && \/all tunnels\/i\.test\(label\)\) \{\s*go\(\(\) => \{ location\.hash = '#\/servers'; \}\)/.test(chipSlice),
    'G-WG-ALLTUNNELS: the WireGuard "All tunnels" chipbtn navigates to Servers, where the tunnels live (was a generic dead reason)');
  ok(/currentScreen === 'openvpn' && \/ovpn:\\\/\\\/ link\/i\.test\(label\)\) \{\s*go\(async \(\) => \{\s*const text = await emberPrompt/.test(chipSlice) &&
     /EP\.parseOvpn\(text/.test(chipSlice) && /addProfiles\(\[p\]\)/.test(chipSlice),
    'G-OVPN-LINK: the OpenVPN "ovpn:// link" chipbtn prompts for profile text, parses it and adds the profile (was a generic dead reason)');
  ok(/currentScreen === 'urnetwork' && \/best available\/i\.test\(label\)\) \{\s*go\(\(\) => toggleConnect\('urnetwork'\)\)/.test(chipSlice),
    'G-UR-BEST-CHIPBTN: the URnetwork template "Best Available" chipbtn runs the managed-profile connect');
  ok(/currentScreen === 'urnetwork' && \/pick country\/i\.test\(label\)\) \{\s*go\(\(\) => \{ const el = document\.getElementById\('ur-countries-row'\)/.test(chipSlice),
    'G-UR-PICK-COUNTRY: the "Pick country" chipbtn scrolls to the SDK countries row');
  ok(/\(currentScreen === 'emberwarp' \|\| currentScreen === 'masque'\) && \/\^\(emberwarp\|masque\)\$\/i\.test\(label\)\) \{\s*go\(\(\) => \{ location\.hash = '#\/' \+ label\.toLowerCase\(\)/.test(chipSlice),
    'G-EW-PROTOCOL-CHIPBTNS: the EmberWarp/MASQUE protocol chipbtns swap the face via location.hash');
  ok(/\/protocol\/i\.test\(nm\)\) \{\s*go\(\(\) => \{ location\.hash = currentScreen === 'emberwarp' \? '#\/masque' : '#\/emberwarp'; \}\)/.test(krowSlice),
    'G-EW-PROTOCOL-KROW: the Protocol krow swaps emberwarp <-> masque');
  ok(/act === 'protoSwap'\) go\(\(\) => \{ location\.hash = eng === 'emberwarp' \? '#\/masque' : '#\/emberwarp'; \}\)/.test(appSrc),
    'G-EW-PROTOCOL-SETTINGS: the Settings Protocol val swaps the face the same way');
  ok(/currentScreen === 'v2ray' && \/subscriptions\/i\.test\(nm\)\) go\(\(\) => \{ location\.hash = '#\/servers'; \}\)/.test(krowSlice) &&
     /currentScreen === 'v2ray' && \/\(routing\|dns\)\/i\.test\(nm\)\) go\(\(\) => \{ location\.hash = '#\/settings'; \}\)/.test(krowSlice),
    'G-V2RAY-KROWS: Subscriptions -> Servers; Routing/DNS -> Settings');
  ok(/const info = \(\) => \{ const c = val\.querySelector\('\.chev'\); if \(c\) c\.remove\(\)/.test(krowSlice) &&
     /else if \(currentScreen === 'psiphon'\) info\(\)/.test(krowSlice) &&
     /else if \(currentScreen === 'urnetwork'\) info\(\)/.test(krowSlice) &&
     /else if \(currentScreen === 'wireguard' && \/dns\/i\.test\(nm\)\) info\(\)/.test(krowSlice),
    'G-INFO-ROWS: info-only krows (Psiphon, UR Source, WireGuard DNS, V2Ray residue) have their chevron stripped — presentation, not controls');
  /* BUILD 2054 update: the Mozilla krow stub this assertion
   * once locked in ('Not wired in this build…') was the F1
   * convicted defect — the owner's dead locations panel. It is
   * DELETED in 2054 (the panel's controls are wired and carry
   * data-ember-wired; repair2054-mozilla-stub-test locks the
   * new truth). The psiphon + lantern honest disables remain. */
  ok(!/currentScreen === 'mozilla'\) disableWithReason\(val, 'Not wired in this build/.test(krowSlice) &&
     /currentScreen === 'psiphon'\) \{\s*disableWithReason\(btn, 'Psiphon region \/ server-entry controls are not wired to the core in this build\.'\)/.test(chipSlice) &&
     /currentScreen === 'lantern'\) \{\s*disableWithReason\(btn, 'Private servers are not in the host Lantern API allow-list yet\.'\)/.test(chipSlice),
    'G-DISABLED-REASONS-TRUE: the remaining engine-page disabled rows state reasons this tree makes true (template residue / no region knob consumed / allow-list); the Mozilla stub disable is gone (BUILD 2054 F1)');
  ok(appSrc.includes("[...document.querySelectorAll('.emlink')][0]") && /em\.onclick = \(\) => toggleConnect\(engineOf\(currentScreen\)\)/.test(appSrc),
    'G-HOME-EMERGENCY-LINK: the Home emergency link drives toggleConnect for the selected engine');
  ok(!/document\.querySelectorAll\('#app \.pill, #app \.round'\)/.test(appSrc) &&
     /routeBtn\.onclick = \(\) => toggleConnect\(engineOf\(currentScreen\)/.test(appSrc),
    'G-PILL-WIRING (2051 scalefix re-pin, owner order 2026-12-01): the pill/round wiring is GONE; the bar button (#route-connect) is the only connect control and drives toggleConnect');

  ok(/act === 'servers'\) go\(\(\) => \{ location\.hash = '#\/servers'; \}\)/.test(appSrc) &&
     /act === 'urPage'\) go\(\(\) => \{ location\.hash = '#\/urnetwork'; \}\)/.test(appSrc),
    'G-SETTINGS-ENGINE-NAV: engine-section Servers vals (WireGuard Selected tunnel, UR Managed profiles) and the UR Accounts val navigate to their real pages');
  ok(/currentScreen === 'urnetwork' && \/managed profiles\/i\.test\(nm\)\) go\(\(\) => \{ location\.hash = '#\/servers'; \}\)/.test(krowSlice),
    'G-UR-MANAGED-KROW: the URnetwork "Managed profiles" krow navigates to Servers');

  /* ================= Kill-switch template copy — FIXED =================
   * BUILD 2055 flip: the kill switch IS wired now (service-held
   * persistent WFP rules; repair2055-killswitch-stub-test locks
   * the driver). The lock's purpose is unchanged — the copy must
   * state the TRUE coverage — so the expectation flips: all four
   * pages carry the wired copy naming the covered engines, none
   * may still claim "Not wired on Windows yet", and the old
   * forbidden overclaim phrases stay banned. */
  const tpl = JSON.parse(tplSrc);
  let ksBad = [], ksStale = [], ksWired = 0;
  for (const page of ['wireguard', 'emberwarp', 'masque', 'lantern']) {
    const s = tpl[page] || '';
    if (/WFP rules hold the line|holds closed instead of leaking/.test(s)) ksBad.push(page);
    if (/Kill switch<\/div><div class="ds">Not wired on Windows yet/.test(s)) ksStale.push(page);
    if (/Kill switch<\/div><div class="ds">Block traffic if the tunnel drops — guards V2Ray, Mozilla and OpenVPN sessions only; other engines are not covered\./.test(s)) ksWired++;
  }
  ok(ksBad.length === 0 && ksStale.length === 0 && ksWired === 4,
    'G-KILLSWITCH-COPY (2055): all four pages state the wired kill switch with its true coverage (V2Ray + Mozilla only); no stale "not wired" claim, no overclaim phrases',
    'bad=' + ksBad.join(',') + ' stale=' + ksStale.join(',') + ' wired=' + ksWired);

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
