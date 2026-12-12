'use strict';
/* BUILD 2063 (W-E) — regression locks: O-2 per-app, H-3 Lantern
 * kill-switch coverage, H-6 Lantern proof + session bytes,
 * H-2 Mozilla OQ-3/OQ-4 record.
 * Run: node electron/tools/build2063-we-stub-test.cjs
 * Real host code with fixture seams; renderer/Go halves are
 * source tripwires (no Electron/Go toolchain on this VM — CI
 * runs go test, where TestPerAppOnlyModeInvertsTheProgramList
 * is the executable Go lock). */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const REPO = path.join(__dirname, '..', '..');
let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
function throws(fn, re) { try { fn(); return false; } catch (e) { return re.test(String(e && e.message || e)); } }
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const srcRepo = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');

/* ---------- O-2 host validation (real code) ---------- */
const { normalizePerApp, TunManager } = require('../host/tun-manager.js');
check('O-2 absent rule = null (default off)', normalizePerApp(null) === null && normalizePerApp(undefined) === null);
check('O-2 exclude empty = null', normalizePerApp({ mode: 'exclude', apps: [] }) === null);
check('O-2 include dedupes case-insensitively',
  JSON.stringify(normalizePerApp({ mode: 'include', apps: ['Telegram.exe', 'telegram.exe'] })) ===
  JSON.stringify({ mode: 'include', apps: ['Telegram.exe'] }));
check('O-2 include empty refused by name',
  throws(() => normalizePerApp({ mode: 'include', apps: [] }), /tunnel nothing/));
check('O-2 path refused by name',
  throws(() => normalizePerApp({ mode: 'exclude', apps: ['C:\\Apps\\x.exe'] }), /not an executable file name/));
check('O-2 wildcard refused',
  throws(() => normalizePerApp({ mode: 'exclude', apps: ['*.exe'] }), /not an executable file name/));
check('O-2 bad mode refused',
  throws(() => normalizePerApp({ mode: 'sometimes', apps: ['a.exe'] }), /mode must be/));

/* ---------- O-2 tun-manager bridge args (real code, stub proc) ---------- */
async function bridgeArgs(perApp) {
  let got = null;
  const proc = {
    addLineHook() {},
    async start(params) { got = params; },
    state() { return { pid: 1 }; },
    async stop() {},
  };
  const tm = new TunManager({ proc, log: { log() {} }, emit() {}, appExeName: 'Ralysnd Ember.exe' });
  await tm.start({ name: 'xray', socksPort: 10808, skip: ['xray.exe'], perApp });
  return got.args;
}
(async () => {
  const inc = await bridgeArgs({ mode: 'include', apps: ['telegram.exe'] });
  check('O-2 include -> bridge -only with only-list', inc.includes('-only') &&
    inc.join(' ').includes('-skip telegram.exe') && !inc.join(' ').includes('xray.exe'), inc.join(' '));
  const exc = await bridgeArgs({ mode: 'exclude', apps: ['steam.exe'] });
  check('O-2 exclude -> skip list gains app, no -only', !exc.includes('-only') &&
    exc.join(' ').includes('-skip xray.exe') && exc.join(' ').includes('-skip steam.exe'), exc.join(' '));
  const off = await bridgeArgs(null);
  check('O-2 off -> engine skip only (unchanged shape)', !off.includes('-only') &&
    off.join(' ') === '-proxy 127.0.0.1:10808 -skip xray.exe', off.join(' '));

  /* ---------- H-3 Lantern identification (real code) ---------- */
  const { identifyLanternAdapter, resolveKillSwitchTarget, createSvcRouter } = require('../host/integration.js');
  const base = new Set([1, 2]);
  check('H-3 exactly one new adapter identified',
    identifyLanternAdapter([{ index: 1, alias: 'Wi-Fi' }, { index: 9, alias: 'Lantern' }], base) === 9);
  check('H-3 Firefox VPN adapter never claimed as Lantern',
    throws(() => identifyLanternAdapter([{ index: 7, alias: 'Firefox VPN' }], base), /no new tunnel adapter/));
  check('H-3 zero new adapters refused by name',
    throws(() => identifyLanternAdapter([{ index: 1, alias: 'Wi-Fi' }], base), /could not be identified/));
  check('H-3 several new adapters refused (never guess)',
    throws(() => identifyLanternAdapter([{ index: 9, alias: 'A' }, { index: 10, alias: 'B' }], base), /refusing to guess/));
  check('H-3 no baseline refused by name',
    throws(() => identifyLanternAdapter([], null), /no pre-connect adapter baseline/));
  const corePaths = { root: 'C:\\Ember', path: (k) => 'C:\\Ember\\' + k + '.exe' };
  const target = resolveKillSwitchTarget('lantern', {
    ifTable: () => [{ index: 1, alias: 'Wi-Fi' }, { index: 9, alias: 'Lantern' }],
    lanternBaseline: base, corePaths,
  });
  check('H-3 lantern target = identified index + lanternd program',
    target.interfaceIndex === 9 && target.programs[0].includes('lanternd'), JSON.stringify(target));

  /* Router: baseline snapshot -> arm -> adapterStats (real router) */
  let table = [{ index: 1, alias: 'Wi-Fi' }];
  let armedWith = null;
  const router = createSvcRouter({
    managers: {
      tun: { ifIndex: 0 },
      lantern: {
        async start() { table = [...table, { index: 9, alias: 'Lantern' }]; return {}; },
        async stop() { return {}; }, async state() { return { running: true }; },
        async call() { return { status: 200, body: '"connected"' }; },
      },
    },
    corePaths,
    ifTable: () => table,
    adapterBytes: (i) => ({ up: 5000, down: 9000, ok: i === 9 }),
    killswitchRun: async (verb, t) => { armedWith = t; return { armed: true }; },
  });
  await router('lantern.start', {});
  await router('killswitch.arm', { engine: 'lantern' });
  check('H-3 router arms Lantern on the diff-identified adapter',
    armedWith && armedWith.interfaceIndex === 9, JSON.stringify(armedWith));
  const stats = await router('lantern.adapterStats', {});
  check('H-6 adapterStats returns real counters for identified adapter',
    stats.interfaceIndex === 9 && stats.upBytes === 5000 && stats.downBytes === 9000, JSON.stringify(stats));

  /* ---------- renderer / Go source locks ---------- */
  const app = src('renderer/app.js');
  const ctrl = src('renderer/controllers.js');
  check('H-3 renderer covers lantern in KILLSWITCH_ENGINES',
    /KILLSWITCH_ENGINES = \['v2ray', 'mozilla', 'lantern'\]/.test(app));
  check('H-3 old not-covered warning gone', !app.includes('does not cover Lantern'));
  /* BUILD 2064 (M-1): +2 custom connect branches. */
  check('O-2 perAppOpts at 7 connect sites (6 V2Ray + Mozilla)',
    (app.match(/perApp: perAppOpts\(\)/g) || []).length === 7,
    'found ' + (app.match(/perApp: perAppOpts\(\)/g) || []).length);
  check('O-2 defaults OFF in main + renderer mirror',
    /perAppEnabled: false/.test(src('main.js')) && /perAppEnabled: false/.test(app));
  check('O-2 split-tunneling row is live (panel, not disabled)',
    app.includes('togglePerAppPanel') && !app.includes('Android-only concept'));
  check('O-2 controllers forward perApp to tun.start (both sites)',
    (ctrl.match(/perApp:/g) || []).length >= 2);
  check('H-6 Lantern proof verdict: unchanged exit IP fails',
    ctrl.includes('the exit IP did not change'));
  /* BUILD 2067 re-pin (sweep fail): A2-H1 inserted gen
   * rechecks + rationale between the proof await and the
   * first Connected stamp (distance 900 -> 1457 chars) —
   * stale shape lock, not a regression. Re-pinned WITHOUT
   * weakening: window widened AND a stale-gen recheck is
   * now required between proof return and the stamp. */
  check('H-6 Connected stamped only after proof [2064 M-2R: dual-family baselineIps; 2067 A2-H1 re-pin]',
    /const proof = await this\._trafficProof\(baselineIps, gen\);[\s\S]{0,2000}engineState\.set\('lantern', 'Connected'\)/.test(ctrl) &&
    /await this\._trafficProof\(baselineIps, gen\);[\s\S]{0,2000}if \(this\._gen\.stale\(gen\)\) throw connectCancelledError\('Lantern'\);[\s\S]{0,2000}engineState\.set\('lantern', 'Connected'\)/.test(ctrl) &&
    ctrl.indexOf("engineState.set('lantern', 'Connected')") > ctrl.indexOf('await this._trafficProof(baselineIps, gen)'));
  /* BUILD 2066 re-pin (sweep1 fail, HC): the old lock was a
   * bare substring ('traffic was not proven through its
   * tunnel') that LM-1's teardown rewrite reworded to
   * 'was not proven through its tunnel (' + proof.reason —
   * stale lock, not a regression: proof failure still
   * disconnects and never stamps Connected. Re-pinned to
   * the honest LM-1 shape WITHOUT weakening: inside the
   * !proof.ok block there must be a disconnect POST, a
   * status poll deciding the claim (confirmedDown), the
   * disconnected-instead-of-Connected claim only under
   * confirmedDown, NO success return, and Connected set
   * only under the still-connected may-live branch. */
  check('H-6 proof failure disconnects/teardown instead of Connected [2066 LM-1 re-pin]',
    (() => {
      const proofAt = ctrl.indexOf('const proof = await this._trafficProof(baselineIps, gen);');
      const i = ctrl.indexOf('\n            if (!proof.ok) {', proofAt);
      const j = ctrl.indexOf("shellLogSvc('shell lantern proof ok:", i);
      if (proofAt < 0 || i < 0 || j < 0) return false;
      const block = ctrl.slice(i, j);
      const post = block.indexOf("await this._trackedDaemonPost('disconnect', '/vpn/disconnect').promise"); // ADV-1/2 re-pin: tracked POST
      const poll = block.indexOf('afterWord = await this._statusWord();');
      const confirmed = block.indexOf('if (confirmedDown) {');
      const claim = block.indexOf('The session was disconnected instead of showing Connected.');
      const stillUp = block.indexOf("if (afterWord === 'connected') {");
      const connectedSets = [...block.matchAll(/engineState\.set\('lantern', 'Connected'\)/g)]
        .map(m => m.index);
      return block.includes("'was not proven through its tunnel (' + proof.reason") &&
        post >= 0 && poll > post && confirmed > poll && claim > confirmed &&
        block.includes('throw new Error(proofClause +') &&
        !block.includes('return { ok: true') &&
        connectedSets.length === 1 && stillUp >= 0 &&
        connectedSets[0] > stillUp &&
        block.includes('its traffic is NOT ') &&
        block.includes('unconfirmed.keepLanternWord = true;');
    })());
  check('H-6 session bytes recorded from controller counters',
    app.includes('lastSessionBytes') && ctrl.includes('lantern.adapterStats'));
  check('O-2 Go only-mode + bridge -only + Go lock test exist',
    srcRepo('core/internal/tunservice/programs.go').includes('ProgramsOnly') &&
    srcRepo('core/cmd/ember-tun-bridge/main.go').includes('"only"') &&
    srcRepo('core/internal/tunservice/programs_test.go').includes('TestPerAppOnlyModeInvertsTheProgramList'));
  check('H-2 armanlife credit stays', src('renderer/mozilla-credit-fragment.html').includes('armanlife'));
  check('templates: split row no longer Android, kill switch guards Lantern',
    !src('renderer/templates.json').includes('Android ›') &&
    src('renderer/templates.json').includes('guards V2Ray, Mozilla and Lantern'));


  /* ---------- BUILD 2063 fix round locks (L-R5/H-R6 verdict) ---------- */
  {
    const { identifyLanternAdapter: identify2 } = require('../host/integration.js');
    const baselineMap = new Map([[1, 'Wi-Fi\u0000Intel'], [5, 'Old\u0000OldDesc']]);
    check('L-R5 index reuse by foreign adapter is fresh, not the baseline row',
      identify2([{ index: 1, alias: 'Wi-Fi', description: 'Intel' },
                 { index: 5, alias: 'Lantern', description: 'Wintun' }], baselineMap) === 5);
    check('L-R5 pinned identity matches across renumbering, foreign reuse refused',
      identify2([{ index: 12, alias: 'Lantern', description: 'Wintun' },
                 { index: 5, alias: 'Foreign', description: 'Other' }],
        baselineMap, 'Lantern\u0000Wintun') === 12 &&
      throws(() => identify2([{ index: 5, alias: 'Foreign', description: 'Other' }],
        baselineMap, 'Lantern\u0000Wintun'), /no longer present/));
    /* H-R6 verdict by effect: extract tunProofVerdict */
    const ctrlSrc2 = src('renderer/controllers.js');
    const vStart = ctrlSrc2.indexOf('function tunProofVerdict');
    const vEnd = ctrlSrc2.indexOf('async function fetchThroughTunProof', vStart);
    const verdict = eval(ctrlSrc2.slice(vStart, vEnd) + ';tunProofVerdict');
    check('RR-5 no IP comparison = no pass (tun-fallback closed)',
      verdict({ systemOk: true, systemIp: null, socksIp: '203.0.113.20' }).ok === false &&
      verdict({ systemOk: true, systemIp: null, socksIp: null }).ok === false &&
      !ctrlSrc2.includes("via: 'tun-fallback'") &&
      ctrlSrc2.includes('EXIT_IP_FALLBACK_URL'));
    check('H-R6 proof fails when exit IPs differ (direct traffic)',
      verdict({ systemOk: true, systemIp: '198.51.100.10', socksIp: '203.0.113.20' }).ok === false &&
      verdict({ systemOk: true, systemIp: '203.0.113.20', socksIp: '203.0.113.20' }).ok === true &&
      verdict({ shellDirect: true, socksIp: '203.0.113.20' }).via === 'socks+bridge' &&
      verdict({ shellDirect: true, socksIp: null }).ok === false);
  }

  console.log('\nbuild2063-we: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
