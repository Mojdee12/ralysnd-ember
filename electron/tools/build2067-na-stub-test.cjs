'use strict';
/* BUILD 2067 fix round NA — adversarial round-9 ADV9-1
 * (Medium) + ADV9-2 (Low).
 *
 * ADV9-1: v2rayLiveSocksPort was face-blind — it keyed on
 * selectedProfileFor('v2ray') (selected profile only when
 * Xray, else the first Xray profile), so a sing-box
 * session never matched and the derivation fell back to
 * settings socksPort 10808. In proxy capture mode
 * (tunMode off, opt-in) the Windows system proxy pointed
 * at the dead Xray port under a Connected word.
 * ADV9-2: blockedWatcher.tick probed CTRLS['v2ray']
 * .cfg.socksPort (10808) on a sing-box session — an idle
 * healthy tunnel false-alerted "Connected but blocked";
 * its adopted-session downlink fallback read the first
 * Xray profile's counters via selectedProfileFor.
 *
 * Fix: one face-aware derivation (v2rayLiveSocksPort
 * beside liveProfileSession) — running face beats
 * connecting face, trafficSession/selected profile face
 * breaks ties and covers the no-face-live corner, a
 * sing-box face never falls back to the Xray settings
 * port. Both consumers (sysproxy set + error note,
 * blocked probe + downlink) use it; the speed/DNS live
 * shortcuts' cfg-missing fallback goes through the same
 * face port helper. Audit: donorSocksAddress already
 * face-aware (ADV8-1); donor/toggle spawn ports are
 * Xray-face by construction (sing-box branches pass
 * 20862); traffic poller keys on sbLive; proof opts are
 * per-face at every connect site.
 *
 * Method: REAL chunks extracted verbatim from app.js
 * (derivation, blockedWatcher, sysproxyOnWord + chain)
 * under stub faces/store/settings. Mutations re-blind
 * the derivation, the probe, and the downlink fallback,
 * each resurrecting its exact bug.
 * Run: node electron/tools/build2067-na-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const appSrc = fs.readFileSync(
  path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8')
  .replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name +
    (!cond && extra !== undefined ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sliceOf = (src, from, to) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('slice not found: ' + from);
  return src.slice(a, b);
};

const deriveChunk = sliceOf(appSrc, 'function connectedProfileFor',
    'async function addProfiles') +
  sliceOf(appSrc, 'function v2rayFaceSocksPort',
  'function wireServersPage'); // ADV11-1 session derivation
const watcherChunk =
  appSrc.match(/const BLOCKED_(MIN_CONNECTED_MS|WINDOW_MS|TICK_MS|DOWNLINK_EPSILON) = \d+;/g).join('\n') +
  '\n' + sliceOf(appSrc, 'function blockedVerdict',
    'function showBlockedAlert') +
  sliceOf(appSrc, 'const blockedWatcher = {',
    '/* ---------- emergency-connect walk');
const sysproxyChunk = sliceOf(appSrc, 'let activeSysproxyServer',
  'function lanternSessionOnWord');

/* One fresh vm world per case: stub faces/store/settings,
 * real derivation + watcher + sysproxy chunks. */
function makeWorld(opts) {
  opts = opts || {};
  const W = {
    svcCalls: [], notes: [], probes: [], alerts: 0,
    settings: Object.assign(
      { socksPort: 10808, tunMode: false, connectedButBlocked: true },
      opts.settings || {}),
  };
  const face = (port, extra) => Object.assign(
    { running: false, cfg: { socksPort: port } }, extra || {});
  const ctx = vm.createContext({
    console,
    CTRLS: {
      v2ray: face(10808, opts.xray),
      singbox: face(20862, opts.singbox),
    },
    store: {
      profiles: opts.profiles || [
        { id: 'x1', engine: 'v2ray', downBytes: 111 },
        { id: 's1', engine: 'singbox', downBytes: 777 },
      ],
      selectedProfileId: opts.selectedId || 's1',
    },
    trafficSession: opts.trafficSession || null,
    v2rayAttemptProfile: null, // ADV11-1
    engineState: { get: () => opts.word || 'Connected' },
    isConnectedWord: (w) => String(w || '').trim().toLowerCase() === 'connected',
    settingGet: (k) => W.settings[k],
    selectedProfileFor: (engine) => {
      const sel = ctx.store.profiles.find(
        (p) => p.id === ctx.store.selectedProfileId) || null;
      if (sel && sel.engine === engine) return sel;
      return ctx.store.profiles.find((p) => p.engine === engine) || null;
    },
    EP: { resolveDnsServers: () => ['8.8.8.8'] },
    apiPost: async (url, body) => {
      W.probes.push({ url, body });
      return { ok: opts.probeOk !== false };
    },
    svc: async (verb, arg) => {
      W.svcCalls.push({ verb, arg });
      if (opts.svcThrows) throw new Error('helper refused');
      return { ours: true, taken: false };
    },
    showSvcNote: (t) => { W.notes.push(t); },
    shellLog: () => {},
    showBlockedAlert: () => { W.alerts++; },
    clearBlockedAlert: () => {},
    setInterval, clearInterval,
  });
  ctx.selectedProfile = () => ctx.store.profiles.find(
    (p) => p.id === ctx.store.selectedProfileId) || null;
  vm.runInContext((opts.deriveChunk || deriveChunk) + '\n' +
    (opts.watcherChunk || watcherChunk) + '\n' + sysproxyChunk +
    '\nthis.__port = v2rayLiveSocksPort;' +
    '\nthis.__watcher = blockedWatcher;' +
    '\nthis.__sysproxyOnWord = sysproxyOnWord;', ctx);
  W.ctx = ctx;
  return W;
}
const SB_SESSION = { engine: 'v2ray', profileId: 's1', down: 0 };
const X_SESSION = { engine: 'v2ray', profileId: 'x1', down: 0 };

(async () => {
  /* ---- NA-0 source locks ---- */
  ok(!deriveChunk.includes("selectedProfileFor('v2ray')") &&
     deriveChunk.includes("key: 'singbox', face: CTRLS.singbox") &&
     deriveChunk.includes("if (key === 'singbox') return 20862;"),
    'NA-0a derivation is face-keyed; sing-box never falls back to settings');
  ok(watcherChunk.includes('socksPort: v2rayLiveSocksPort(),') &&
     watcherChunk.includes('v2raySessionProfile()') &&
     !watcherChunk.includes('const c = CTRLS[eng];'),
    'NA-0b blocked probe + downlink use the face-aware derivation');
  ok((appSrc.match(/v2rayFaceSocksPort\(live\.ctrl === CTRLS\.singbox/g) || []).length === 2,
    'NA-0c speed/DNS live shortcuts: cfg-missing fallback face-aware (audit)');
  ok(appSrc.includes('tunMode: true') &&
     appSrc.includes('connectedButBlocked: true'),
    'NA-0d defaults unchanged (tunMode on; blocked alert owner exception on)');

  /* ---- NA-1 ADV9-1 exact: sing-box live, proxy mode —
   * sysproxy set names 20862. Xray control names 10808. */
  {
    const W = makeWorld({ singbox: { running: true },
      trafficSession: SB_SESSION });
    ok(W.ctx.__port() === 20862, 'NA-1a sing-box live port is 20862',
      'port=' + W.ctx.__port());
    W.ctx.__sysproxyOnWord('v2ray', 'Connected');
    await sleep(20);
    ok(W.svcCalls.length === 1 && W.svcCalls[0].verb === 'sysproxy.set' &&
       W.svcCalls[0].arg.server === 'socks=127.0.0.1:20862',
      'NA-1 (ADV9-1) system proxy set to the sing-box SOCKS, not dead 10808',
      JSON.stringify(W.svcCalls));
  }
  {
    const W = makeWorld({ xray: { running: true },
      selectedId: 'x1', trafficSession: X_SESSION });
    W.ctx.__sysproxyOnWord('v2ray', 'Connected');
    await sleep(20);
    ok(W.ctx.__port() === 10808 &&
       W.svcCalls[0].arg.server === 'socks=127.0.0.1:10808',
      'NA-1b Xray control: live port + sysproxy stay 10808 exactly');
  }
  {
    /* Set failure note names the face port for hand config. */
    const W = makeWorld({ singbox: { running: true },
      trafficSession: SB_SESSION, svcThrows: true });
    W.ctx.__sysproxyOnWord('v2ray', 'Connected');
    await sleep(20);
    ok(W.notes.length === 1 && /127\.0\.0\.1:20862/.test(W.notes[0]),
      'NA-1c sysproxy failure note names 20862 on a sing-box session',
      W.notes[0]);
  }

  /* ---- NA-2 adopted sessions (no trafficSession) ---- */
  ok(makeWorld({ singbox: { running: true } }).ctx.__port() === 20862,
    'NA-2a adopted sing-box (selected sing-box, no session) -> 20862');
  ok(makeWorld({ xray: { running: true }, selectedId: 'x1' }).ctx.__port() === 10808,
    'NA-2b adopted Xray control -> 10808');

  /* ---- NA-3 flight tier + running beats flight ---- */
  ok(makeWorld({ singbox: { _connectFlight: {} } }).ctx.__port() === 20862,
    'NA-3a sing-box connecting (flight, not yet running) -> 20862');
  ok(makeWorld({ singbox: { _unsettledOps: new Set([{ kind: 'connect' }]) } })
      .ctx.__port() === 20862,
    'NA-3b sing-box connect op unsettled -> 20862');
  ok(makeWorld({ xray: { running: true }, singbox: { _connectFlight: {} },
      selectedId: 'x1', trafficSession: X_SESSION }).ctx.__port() === 10808,
    'NA-3c running Xray beats connecting sing-box (serving port kept)');
  ok(makeWorld({ singbox: { running: true }, xray: { _connectFlight: {} },
      trafficSession: SB_SESSION }).ctx.__port() === 20862,
    'NA-3d running sing-box beats connecting Xray');
  ok(makeWorld({ singbox: { _unsettledOps: new Set([{ kind: 'stop' }]) },
      selectedId: 'x1' }).ctx.__port() === 10808,
    'NA-3e stop-only sing-box face does not win the flight tier');

  /* ---- NA-4 both running: session face, then selected ---- */
  ok(makeWorld({ xray: { running: true }, singbox: { running: true },
      trafficSession: SB_SESSION }).ctx.__port() === 20862,
    'NA-4a both running + sing-box session -> 20862');
  ok(makeWorld({ xray: { running: true }, singbox: { running: true },
      selectedId: 'x1', trafficSession: X_SESSION }).ctx.__port() === 10808,
    'NA-4b both running + Xray session -> 10808');
  ok(makeWorld({ xray: { running: true }, singbox: { running: true } })
      .ctx.__port() === 20862,
    'NA-4c both running, no session, selected sing-box -> 20862');

  /* ---- NA-5 no face live / cfg corners ---- */
  ok(makeWorld({ settings: { socksPort: 10999 } }).ctx.__port() === 20862,
    'NA-5a nothing live, selected sing-box -> 20862, never settings 10999');
  ok(makeWorld({ selectedId: 'none', settings: { socksPort: 10999 } })
      .ctx.__port() === 10999,
    'NA-5b nothing live, no v2ray/singbox profile -> settings fallback kept');
  ok(makeWorld({ singbox: { running: true, cfg: {} },
      trafficSession: SB_SESSION }).ctx.__port() === 20862,
    'NA-5c sing-box cfg missing -> 20862, not settings');
  ok(makeWorld({ singbox: { running: true, cfg: { socksPort: 20999 } },
      trafficSession: SB_SESSION }).ctx.__port() === 20999,
    'NA-5d sing-box cfg port respected verbatim');

  /* ---- NA-6 ADV9-2 exact: idle sing-box tick probes
   * 20862; healthy probe = no alert; failed probe on the
   * real face still alerts; Xray control probes 10808. */
  async function tickWorld(opts) {
    const W = makeWorld(opts);
    const w = W.ctx.__watcher;
    w.engine = 'v2ray';
    w.since = Date.now() - 61000;
    w.samples = [{ t: w.since, down: 0 }];
    w.dismissed = false; w.failedProbes = 0;
    await w.tick();
    return W;
  }
  {
    const W = await tickWorld({ singbox: { running: true },
      trafficSession: SB_SESSION, probeOk: true });
    ok(W.probes.length === 1 && W.probes[0].body.socksPort === 20862 &&
       W.alerts === 0,
      'NA-6 (ADV9-2) idle sing-box session probed on 20862; healthy -> no false alert',
      JSON.stringify(W.probes));
  }
  {
    const W = await tickWorld({ singbox: { running: true },
      trafficSession: SB_SESSION, probeOk: false });
    ok(W.probes[0].body.socksPort === 20862 && W.alerts === 1,
      'NA-6b genuine blocked sing-box (probe fails on its own face) still alerts');
  }
  {
    const W = await tickWorld({ xray: { running: true },
      selectedId: 'x1', trafficSession: X_SESSION, probeOk: true });
    ok(W.probes.length === 1 && W.probes[0].body.socksPort === 10808 &&
       W.alerts === 0,
      'NA-6c Xray control: probe stays 10808 exactly');
  }

  /* ---- NA-7 downlink fallback follows the session face ---- */
  {
    const W = makeWorld({ singbox: { running: true } });
    ok(W.ctx.__watcher.downlink('v2ray') === 777,
      'NA-7 (ADV9-2) adopted sing-box downlink reads its own profile (777), not first Xray (111)');
    const W2 = makeWorld({ xray: { running: true }, selectedId: 'x1' });
    ok(W2.ctx.__watcher.downlink('v2ray') === 111,
      'NA-7b Xray control downlink reads the Xray profile');
  }

  /* ---- NA-8 MUTATION: derivation re-blinded to the
   * Xray face only (the pre-fix shape) — sysproxy and
   * probe land on dead 10808 under a sing-box session. */
  {
    const mutated = deriveChunk
      .replace("{ key: 'singbox', face: CTRLS.singbox }",
        "{ key: 'v2ray', face: CTRLS.v2ray }")
      .replace("const prefKey = pref ? (pref.engine === 'singbox' ? 'singbox' : 'v2ray') : null;",
        "const prefKey = 'v2ray';");
    ok(mutated !== deriveChunk, 'NA-8a mutation applied (derivation face-blind)');
    const W = makeWorld({ singbox: { running: true },
      trafficSession: SB_SESSION, deriveChunk: mutated });
    W.ctx.__sysproxyOnWord('v2ray', 'Connected');
    await sleep(20);
    ok(W.ctx.__port() === 10808 &&
       W.svcCalls[0].arg.server === 'socks=127.0.0.1:10808',
      'NA-8 (ADV9-1 MUTATION) face-blind derivation sets sysproxy to dead 10808 — NA-1 bites');
  }

  /* ---- NA-9 MUTATION: probe reverted to CTRLS[eng] ---- */
  {
    const mutated = watcherChunk.replace(
      'socksPort: v2rayLiveSocksPort(),',
      'socksPort: CTRLS[eng].cfg.socksPort,');
    ok(mutated !== watcherChunk, 'NA-9a mutation applied (probe face-blind)');
    const W = await tickWorld({ singbox: { running: true },
      trafficSession: SB_SESSION, probeOk: false,
      watcherChunk: mutated });
    ok(W.probes[0].body.socksPort === 10808 && W.alerts === 1,
      'NA-9 (ADV9-2 MUTATION) Xray-port probe false-alerts the healthy sing-box session — NA-6 bites');
  }

  /* ---- NA-10 MUTATION: downlink reverted to
   * selectedProfileFor ---- */
  {
    const mutated = watcherChunk.replace(
      "const p = engine === 'v2ray' ? v2raySessionProfile() : selectedProfileFor(engine);",
      'const p = selectedProfileFor(engine);');
    ok(mutated !== watcherChunk, 'NA-10a mutation applied (downlink face-blind)');
    const W = makeWorld({ singbox: { running: true },
      watcherChunk: mutated });
    ok(W.ctx.__watcher.downlink('v2ray') === 111,
      'NA-10 (ADV9-2 MUTATION) downlink reads first Xray profile (111) — NA-7 bites');
  }

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.log('HARNESS ERROR: ' + (e && e.stack || e));
  process.exit(1);
});
