'use strict';
/* BUILD 2064 worker W-D regression locks: L-5 (plain restore
 * omitting sections resets them — Replace ALL means all),
 * L-10 (Lantern proof never passes fetch-only without a
 * baseline exit IP), L-9 (Mozilla OQ-3 delta: upstream 1.0.22
 * settings-reset endpoint ported, armanlife credit intact).
 * Run: node electron/tools/build2064-wd-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(__dirname, '..', '..');
let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const srcRepo = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');

/* ---------- L-10: lanternProofVerdict, every branch ---------- */
const ctrl = src('renderer/controllers.js');
{
  const vStart = ctrl.indexOf('function normalizeExitIp'); // F2 M-1 helper rides the extraction
  const vEnd = ctrl.indexOf('async function systemExitIps', vStart);
  check('L-10 verdict extractable', vStart >= 0 && vEnd > vStart);
  const verdict = eval(ctrl.slice(vStart, vEnd) + ';lanternProofVerdict');
  check('L-10 fetch failed -> fail',
    verdict({ fetchOk: false, baselineIp: '1.2.3.4', exitIp: null }).ok === false);
  check('L-10 fetch ok but NO baseline -> fail by name (the L-10 hole)',
    verdict({ fetchOk: true, baselineIp: null, exitIp: '5.6.7.8' }).ok === false &&
    /direct exit IP could not be read/.test(verdict({ fetchOk: true, baselineIp: null, exitIp: '5.6.7.8' }).reason) &&
    /Try connecting again/.test(verdict({ fetchOk: true, baselineIp: undefined, exitIp: '5.6.7.8' }).reason));
  check('L-10 baseline but no exit IP -> fail',
    verdict({ fetchOk: true, baselineIp: '1.2.3.4', exitIp: null }).ok === false);
  check('L-10 exit == baseline (direct traffic) -> fail',
    verdict({ fetchOk: true, baselineIp: '1.2.3.4', exitIp: '1.2.3.4' }).ok === false &&
    /did not change/.test(verdict({ fetchOk: true, baselineIp: '1.2.3.4', exitIp: '1.2.3.4' }).reason));
  check('L-10 exit changed + fetch ok -> pass',
    verdict({ fetchOk: true, baselineIp: '1.2.3.4', exitIp: '5.6.7.8' }).ok === true);
  check('L-10 empty verdict input -> fail, never pass',
    verdict().ok === false && verdict({}).ok === false);
  /* Baseline acquisition: retry once + second vendor, by source
   * tripwire (the connect path itself needs the daemon). */
  /* BUILD 2065 F2b re-pin: baseline/exit share ONE bound
   * (LANTERN_PROBE_BOUND_MS; was 6000 vs 12000, adversarial2
   * L-2) and the retry fires when no family was learned
   * or a missing family's probe never settled (was: only
   * when none learned), merging fill-missing. */
  check('F4 M-2R baseline per-family, retried for missing-unsettled family, equal bound',
    ctrl.includes('baselineIps = await systemExitIps(LANTERN_PROBE_BOUND_MS);') &&
    ctrl.includes('const missingUnsettled = [4, 6].some(f => !baselineIps[f] &&') &&
    ctrl.includes('const exitIps = await systemExitIps(LANTERN_PROBE_BOUND_MS);') &&
    !ctrl.includes('systemExitIps(6000)') && !ctrl.includes('systemExitIps(12000)'));
  check('L-10 no fetch-only pass text remains',
    !ctrl.includes('no baseline exit IP to compare'));
  /* F2 adversarial M-1: cross-family / representation mismatch
   * must never pass as "exit changed". */
  const v6base = verdict({ fetchOk: true, baselineIp: '2001:db8::1', exitIp: '203.0.113.7' });
  check('F2 M-1 v6 baseline + v4 exit (same host direct) -> fail unverified',
    v6base.ok === false && /different IP families/.test(v6base.reason) &&
    /unverified, not changed/.test(v6base.reason), v6base.reason);
  check('F2 M-1 v4 baseline + v6 exit -> fail unverified',
    verdict({ fetchOk: true, baselineIp: '203.0.113.7', exitIp: '2001:db8::1' }).ok === false);
  check('F2 M-1 v6 compressed vs expanded same address -> fail (did not change)',
    verdict({ fetchOk: true, baselineIp: '2001:0db8:0000:0000:0000:0000:0000:0001',
      exitIp: '2001:DB8::1' }).ok === false &&
    /did not change/.test(verdict({ fetchOk: true,
      baselineIp: '2001:db8:0:0:0:0:0:1', exitIp: '2001:db8::1' }).reason));
  check('F2 M-1 v6 embedded-v4 tail equals hex form -> fail',
    verdict({ fetchOk: true, baselineIp: '::ffff:203.0.113.7',
      exitIp: '0:0:0:0:0:ffff:cb00:7107' }).ok === false);
  check('F2 M-1 genuine same-family change passes (v6 and v4)',
    verdict({ fetchOk: true, baselineIp: '2001:db8::1', exitIp: '2001:db8::2' }).ok === true &&
    verdict({ fetchOk: true, baselineIp: '203.0.113.7', exitIp: '198.51.100.9' }).ok === true);
  check('F2 M-1 unparseable read -> fail unverified, never pass',
    verdict({ fetchOk: true, baselineIp: '999.1.1.1', exitIp: '5.6.7.8' }).ok === false &&
    verdict({ fetchOk: true, baselineIp: '1.2.3.4', exitIp: 'not-an-ip' }).ok === false);
  /* F4 M-2R: dual-family baseline — v6 trace baseline + v4
   * ipify baseline, v4 Lantern exit compares same-family. */
  check('F4 M-2R v6+v4 baseline, v4 exit changed -> pass (systematic split fixed)',
    verdict({ fetchOk: true,
      baselineIps: { 6: '2001:db8::1', 4: '203.0.113.7' },
      exitIps: { 4: '198.51.100.9' } }).ok === true);
  check('F4 M-2R v6+v4 baseline, v4 exit == v4 baseline -> fail (direct)',
    verdict({ fetchOk: true,
      baselineIps: { 6: '2001:db8::1', 4: '203.0.113.7' },
      exitIps: { 4: '203.0.113.7' } }).ok === false);
  check('F4 M-2R one family changed + other unchanged -> fail (partial direct)',
    verdict({ fetchOk: true,
      baselineIps: { 6: '2001:db8::1', 4: '203.0.113.7' },
      exitIps: { 6: '2001:db8::2', 4: '203.0.113.7' } }).ok === false &&
    verdict({ fetchOk: true,
      baselineIps: { 6: '2001:db8::1', 4: '203.0.113.7' },
      exitIps: { 6: '2001:db8::1', 4: '198.51.100.9' } }).ok === false);
  check('F4 M-2R both families changed -> pass; baseline-only family uncompared -> pass',
    verdict({ fetchOk: true,
      baselineIps: { 6: '2001:db8::1', 4: '203.0.113.7' },
      exitIps: { 6: '2001:db8::2', 4: '198.51.100.9' } }).ok === true &&
    /* Baseline family without an exit read stays
     * uncompared (the M-2R systematic-split fix) — the
     * F5 asymmetry is exit-side only. */
    verdict({ fetchOk: true,
      baselineIps: { 6: '2001:db8::1', 4: '203.0.113.7' },
      exitIps: { 6: '2001:db8::2' } }).ok === true &&
    verdict({ fetchOk: true, baselineIps: { 6: '2001:db8::1' },
      exitIps: { 6: '2001:db8::2' } }).ok === true);
  /* F5 M-2R2: an EXIT family with NO baseline is
   * unverified and fails even when the other family
   * paired and changed — both directions. (F4 asserted
   * the mirror as a pass; that was the weakening.) */
  check('F5 M-2R2 exit family without baseline -> fail unverified (both directions)',
    verdict({ fetchOk: true, baselineIps: { 4: '203.0.113.7' },
      exitIps: { 4: '198.51.100.9', 6: '2001:db8::1' } }).ok === false &&
    /IPv6 exit IP has no IPv6 baseline/.test(verdict({ fetchOk: true,
      baselineIps: { 4: '203.0.113.7' },
      exitIps: { 4: '198.51.100.9', 6: '2001:db8::1' } }).reason) &&
    /unverified/.test(verdict({ fetchOk: true,
      baselineIps: { 4: '203.0.113.7' },
      exitIps: { 4: '198.51.100.9', 6: '2001:db8::1' } }).reason) &&
    verdict({ fetchOk: true, baselineIps: { 6: '2001:db8::1' },
      exitIps: { 6: '2001:db8::2', 4: '198.51.100.9' } }).ok === false &&
    /IPv4 exit IP has no IPv4 baseline/.test(verdict({ fetchOk: true,
      baselineIps: { 6: '2001:db8::1' },
      exitIps: { 6: '2001:db8::2', 4: '198.51.100.9' } }).reason));
  check('F4 M-2R exit family has NO baseline -> fail unverified, never pass',
    verdict({ fetchOk: true, baselineIps: { 6: '2001:db8::1' },
      exitIps: { 4: '198.51.100.9' } }).ok === false &&
    /unverified, not changed/.test(verdict({ fetchOk: true,
      baselineIps: { 6: '2001:db8::1' }, exitIps: { 4: '198.51.100.9' } }).reason) &&
    verdict({ fetchOk: true, baselineIps: { 4: '203.0.113.7' },
      exitIps: { 6: '2001:db8::2' } }).ok === false);
  check('F4 M-2R empty baseline/exit maps -> fail by name',
    verdict({ fetchOk: true, baselineIps: {}, exitIps: { 4: '1.2.3.4' } }).ok === false &&
    verdict({ fetchOk: true, baselineIps: { 4: '1.2.3.4' }, exitIps: {} }).ok === false &&
    verdict({ fetchOk: false, baselineIps: { 4: '1.2.3.4' },
      exitIps: { 4: '5.6.7.8' } }).ok === false);
}

/* ---------- L-10/F4 M-2R: systemExitIps per-family (real code) ---------- */
(async () => {
  const sStart = ctrl.indexOf('async function systemExitIps');
  const sEnd = ctrl.indexOf('const LANTERN_CONNECT_BUDGET_MS', sStart);
  const calls = [];
  let answers = {};
  const sandbox = {
    console,
    EXIT_IP_TRACE_URL: 'https://www.cloudflare.com/cdn-cgi/trace',
    EXIT_IP_FALLBACK_URL: 'https://api.ipify.org',
    sleep: () => new Promise(r => setTimeout(r, 1)),
    apiPost: async (url, body) => { calls.push(body.url); return answers[body.url] || null; },
  };
  vm.createContext(sandbox);
  /* normalizeExitIp rides along (systemExitIps uses it). */
  const nStart = ctrl.indexOf('function normalizeExitIp');
  const nEnd = ctrl.indexOf('function lanternProofVerdict', nStart);
  vm.runInContext(ctrl.slice(nStart, nEnd), sandbox, { filename: 'normalizeExitIp.js' });
  vm.runInContext(ctrl.slice(sStart, sEnd), sandbox, { filename: 'systemExitIps.js' });
  const systemExitIps = sandbox.systemExitIps;
  const TRACE = 'https://www.cloudflare.com/cdn-cgi/trace';
  const IPIFY = 'https://api.ipify.org';

  calls.length = 0;
  answers = { [TRACE]: { ok: true, text: 'fl=1\nip=2001:db8::1\nloc=DE\n' },
    [IPIFY]: { ok: true, text: '203.0.113.7\n' } };
  const both = await systemExitIps(6000);
  /* BUILD 2065 re-pin: a third vendor (api6.ipify.org,
   * IPv6-only) joined the read — explicit per-family
   * probing; assertions otherwise unchanged. */
  check('F4 M-2R trace v6 + ipify v4 -> both families learned, all vendors asked (2065: +api6)',
    both[6] === '2001:db8::1' && both[4] === '203.0.113.7' && calls.length === 3 &&
    calls.includes('https://api6.ipify.org'),
    JSON.stringify(both) + ' ' + calls.join(','));

  answers = { [TRACE]: { ok: true, text: 'ip=9.9.9.9\n' },
    [IPIFY]: { ok: true, text: '8.8.4.4\n' } };
  const v4only = await systemExitIps(6000);
  check('F4 M-2R trace v4 wins its family (same vendor preference as exit read)',
    v4only[4] === '9.9.9.9' && !v4only[6], JSON.stringify(v4only));

  answers = { [TRACE]: { ok: false }, [IPIFY]: { ok: true, text: '8.8.4.4\n' } };
  const fallback = await systemExitIps(6000);
  check('L-10 vendor 1 fails -> vendor 2 bare IP still learned',
    fallback[4] === '8.8.4.4' && !fallback[6], JSON.stringify(fallback));

  answers = { [TRACE]: { ok: false }, [IPIFY]: { ok: true, text: 'not-an-ip' } };
  const none = await systemExitIps(6000);
  check('L-10 both vendors fail/garbage -> {} (proof then fails by name)',
    !none[4] && !none[6], JSON.stringify(none));

  /* ---------- L-5: plain restore resets omitted sections ---------- */
  const profilesSandbox = { console, URL, URLSearchParams, TextDecoder, TextEncoder,
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    btoa: s => Buffer.from(s, 'base64').toString('base64') };
  profilesSandbox.window = profilesSandbox;
  vm.createContext(profilesSandbox);
  vm.runInContext(src('renderer/profiles.js'), profilesSandbox, { filename: 'profiles.js' });
  const P = profilesSandbox.EmberProfiles;

  const appSrc = src('renderer/app.js');
  const bStart = appSrc.indexOf('/* ---------- backup / restore');
  const bEnd = appSrc.indexOf('/* ---------- DPI Lab strategy scan');
  check('L-5 backup section extractable', bStart >= 0 && bEnd > bStart);
  const notes = [];
  const confirms = [];
  let store = null;
  const ctx = {
    console, URL, URLSearchParams, TextEncoder, TextDecoder,
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    crypto: require('crypto').webcrypto,
    EP: P,
    ENGINES: ['v2ray', 'mozilla', 'lantern'],
    window: {},
    showSvcNote: m => notes.push(String(m)),
    emberPrompt: async () => null,
    emberConfirm: async (m) => { confirms.push(String(m)); return true; },
    storeGet: async () => JSON.parse(JSON.stringify(store)),
    storeSet: async (k, v) => { store[k] = v; return true; },
    secretsGet: async () => null,
    secretsListKeys: async () => ({ keys: [] }),
    vaultPutMany: async () => ({ written: [], failed: [] }),
    markInterruptedLanternSessions: () => {},
    rehydrateProfileCredentials: async () => {},
    render: () => {},
    apiPost: async () => ({ ok: true }),
  };
  vm.createContext(ctx);
  Object.defineProperty(ctx, 'store', { get: () => store, set: v => { store = v; } });
  const dStart = appSrc.indexOf('const SETTING_DEFAULTS = {');
  const dEnd = appSrc.indexOf('};', dStart) + 2;
  vm.runInContext(appSrc.slice(dStart, dEnd), ctx, { filename: 'app-defaults.js' });
  vm.runInContext(appSrc.slice(bStart, bEnd), ctx, { filename: 'app-backup.js' });
  const B = vm.runInContext(
    '({ applyBackupData, sanitizeRestoredStoreExtras })', ctx);

  const oldStore = () => ({
    version: 3, settings: {}, profiles: [{ id: 'old' }],
    subscriptions: [{ id: 'old-sub', name: 'Old' }],
    engineSettings: { secret: 'old' },
    lantern: { privateServers: ['lantern://old'], selectedServer: 'old' },
    lanternSessions: [{ startedAt: 1, exit: '6.6.6.6' }],
    groups: ['OldGroup'], selectedEngine: 'v2ray', selectedProfileId: 'old',
  });

  /* The L-5 case: plain backup carrying only settings+profiles. */
  store = oldStore(); notes.length = 0; confirms.length = 0;
  await B.applyBackupData({ settings: {}, profiles: [] });
  check('L-5 plain restore omitting sections clears old subscriptions',
    Array.isArray(store.subscriptions) && store.subscriptions.length === 0,
    JSON.stringify(store.subscriptions));
  check('L-5 plain restore omitting sections clears engineSettings/lantern/sessions/groups',
    JSON.stringify(store.engineSettings) === '{}' &&
    JSON.stringify(store.lantern) === '{"privateServers":[],"selectedServer":null}' &&
    Array.isArray(store.lanternSessions) && store.lanternSessions.length === 0 &&
    Array.isArray(store.groups) && store.groups.length === 0,
    JSON.stringify(store));
  check('L-5 injected resets reported like present-key resets',
    notes.some(n => /subscriptions/.test(n) && /engineSettings/.test(n) &&
      /lantern/.test(n) && /lanternSessions/.test(n) && /plain backup/.test(n)),
    notes.join(' | '));
  check('L-5 confirm copy names engine and Lantern state',
    confirms.some(c => /Replace ALL Ember data/.test(c) && /engine and Lantern state/.test(c)),
    confirms.join(' | '));

  /* Present-but-invalid subscriptions value resets the same way. */
  store = oldStore();
  await B.applyBackupData({ settings: {}, profiles: [], subscriptions: 'junk' });
  check('L-5 plain restore with invalid subscriptions value clears old ones',
    Array.isArray(store.subscriptions) && store.subscriptions.length === 0,
    JSON.stringify(store.subscriptions));

  /* Present valid subscriptions still restore (not blanket-wiped). */
  store = oldStore();
  await B.applyBackupData({ settings: {}, profiles: [],
    subscriptions: [{ id: 'new-sub', name: 'New', autoUpdate: true }] });
  check('L-5 plain restore keeps carried subscriptions, autoUpdate forced off',
    store.subscriptions.length === 1 && store.subscriptions[0].id === 'new-sub' &&
    store.subscriptions[0].autoUpdate === false,
    JSON.stringify(store.subscriptions));

  /* Pure-function lock: absent vs present reporting identical. */
  const absent = {};
  const absentForced = B.sanitizeRestoredStoreExtras(absent, [], { encrypted: false });
  const present = { subscriptions: [], groups: [], engineSettings: { x: 1 },
    lantern: { privateServers: ['lantern://x'], selectedServer: 'x' },
    lanternSessions: [{ startedAt: 1 }] };
  const presentForced = B.sanitizeRestoredStoreExtras(present, [], { encrypted: false });
  check('L-5 absent sections injected + reported; present sections reset + reported',
    JSON.stringify(absent.subscriptions) === '[]' &&
    JSON.stringify(absent.engineSettings) === '{}' &&
    absent.lantern.selectedServer === null && absent.lanternSessions.length === 0 &&
    ['subscriptions', 'groups', 'engineSettings', 'lantern', 'lanternSessions']
      .every(k => absentForced.includes(k)) &&
    ['engineSettings', 'lantern', 'lanternSessions'].every(k => presentForced.includes(k)) &&
    !JSON.stringify(present).includes('lantern://x'),
    JSON.stringify({ absent, absentForced, presentForced }));

  /* Encrypted restore keeps carried sections (passphrase = consent). */
  const enc = { subscriptions: [{ id: 's' }], engineSettings: { a: 1 },
    lantern: { privateServers: ['lantern://mine'], selectedServer: 'mine' },
    lanternSessions: [{ startedAt: 2, exit: '1.1.1.1' }] };
  B.sanitizeRestoredStoreExtras(enc, [], { encrypted: true });
  check('L-5 encrypted restore keeps carried engineSettings/lantern/sessions',
    enc.engineSettings.a === 1 && enc.lantern.selectedServer === 'mine' &&
    enc.lanternSessions.length === 1 && enc.subscriptions.length === 1,
    JSON.stringify(enc));

  /* F2 adversarial L-g: ENCRYPTED restore omitting sections
   * resets them (confirm promises Replace ALL for both kinds),
   * and quota survives the subscription allowlist sanitized. */
  const encAbsent = {};
  const encAbsentForced = B.sanitizeRestoredStoreExtras(encAbsent, [], { encrypted: true });
  check('F2 L-g encrypted absent sections injected + reported',
    JSON.stringify(encAbsent.subscriptions) === '[]' &&
    JSON.stringify(encAbsent.groups) === '[]' &&
    JSON.stringify(encAbsent.engineSettings) === '{}' &&
    JSON.stringify(encAbsent.lantern) === '{"privateServers":[],"selectedServer":null}' &&
    Array.isArray(encAbsent.lanternSessions) && encAbsent.lanternSessions.length === 0 &&
    ['subscriptions', 'groups', 'engineSettings', 'lantern', 'lanternSessions']
      .every(k => encAbsentForced.includes(k)),
    JSON.stringify({ encAbsent, encAbsentForced }));
  const B2 = vm.runInContext('({ sanitizeRestoredSubscription })', ctx);
  const subQ = B2.sanitizeRestoredSubscription(
    { id: 's1', name: 'S', quota: { upload: 5, download: -2, total: 100,
        expire: 1893456000, evil: 'x' }, quotaAt: 12345 },
    { encrypted: false });
  check('F2 L-g quota survives restore allowlist, shape-sanitized',
    subQ && JSON.stringify(subQ.quota) ===
      '{"upload":5,"download":0,"total":100,"expire":1893456000}' &&
    subQ.quotaAt === 12345 && !('evil' in subQ.quota),
    JSON.stringify(subQ));
  const subQBad = B2.sanitizeRestoredSubscription(
    { id: 's2', name: 'S', quota: { upload: 'x', expire: 99999999999999 } },
    { encrypted: true });
  check('F2 L-g absurd quota expiry clamped on restore, no NaN date',
    subQBad && subQBad.quota.expire === 0 && subQBad.quota.upload === 0,
    JSON.stringify(subQBad));

  /* ---------- L-9: Mozilla delta locks (source tripwires) ---------- */
  const dash = srcRepo('core/internal/service/dashboard.go');
  const dashApi = srcRepo('core/internal/service/dashboard_api.go');
  const dashTest = srcRepo('core/internal/service/dashboard_test.go');
  check('L-9 upstream settings-reset endpoint ported (route + handler + ResetConnection caller)',
    dash.includes('mux.HandleFunc("POST /api/settings/reset", s.handleSettingsReset)') &&
    dashApi.includes('func (s *dashboardServer) handleSettingsReset') &&
    dashApi.includes('config.ResetConnection(s.d.config())'));
  check('L-9 upstream TestDashboardSettingsReset ported with it',
    dashTest.includes('func TestDashboardSettingsReset(t *testing.T)') &&
    dashTest.includes('"/api/settings/reset"'));
  const moz = src('renderer/mozilla-arman-controller.js');
  const templates = src('renderer/templates.json');
  check('L-9 armanlife credited by name (controller text + Mozilla page eyebrow)',
    moz.includes("MOZILLA_CREDIT_TEXT = 'Mozilla VPN engine by armanlife") &&
    templates.includes('Firefox VPN &middot; armanlife'));
  check('L-9 WARP/relay excisions stay documented in-tree (not silent drift)',
    srcRepo('core/internal/service/network.go').includes('no WARP in this') &&
    srcRepo('core/internal/service/relay_ech.go').includes('auto_relay.go itself stays excised'));

  console.log('\nbuild2064-wd: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
