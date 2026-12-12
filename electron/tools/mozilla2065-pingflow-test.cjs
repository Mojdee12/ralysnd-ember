'use strict';
/**
 * Mozilla 2065 ping-flow regression locks (owner PC verdict on 2064:
 * after login the server list opens, NO ping, then errors).
 * Arman shape: servers_page.dart _load auto-measures when signed in
 * and pinged_at is null/>10min stale (fresh:false); Test delay is
 * fresh:true; no forced bootstrap gate before ping (core offPass
 * acquires the pass); Recommended/Fastest choice rows; arman sort.
 * Run: node electron/tools/mozilla2065-pingflow-test.cjs
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'renderer', 'app.js'), 'utf8');
const ctrls = fs.readFileSync(path.join(ROOT, 'renderer', 'controllers.js'), 'utf8');
const httpApi = fs.readFileSync(path.join(ROOT, 'host', 'http-api.js'), 'utf8');
const { MozillaArmanController } = require(path.join(ROOT, 'renderer', 'mozilla-arman-controller.js'));

let n = 0;
const ok = (cond, msg) => { n++; assert.ok(cond, msg); console.log('ok', n, '-', msg); };

// --- panel region (paintMozillaLocations) ---
const panelStart = app.indexOf('async function paintMozillaLocations');
const panelEnd = app.indexOf("/* The core's web dashboard", panelStart);
ok(panelStart > 0 && panelEnd > panelStart, 'panel function located');
const panel = app.slice(panelStart, panelEnd);

// L-2065-1 auto-ping on open, arman stale rule
ok(/MOZILLA_PING_STALE_MS = 10 \* 60 \* 1000/.test(app), 'stale bound is arman 10 min');
ok(/const stale = !pingedAtMs \|\| \(Date\.now\(\) - pingedAtMs\) > MOZILLA_PING_STALE_MS/.test(panel), 'auto-test when pinged_at null or stale');
ok(/if \(!noAccounts && \(\(opts && opts\.freshTest\) \|\| \(accountKnown && stale\)\)\)/.test(panel),
  'auto-test gated on a KNOWN account (2066 A-M3: transient status failure must not auto-run into the gate banner); manual freshTest still runs when unknown');
ok(/runPing\(current\.map\(l => l\.code\)\.filter\(Boolean\), !!\(opts && opts\.freshTest\), !\(opts && opts\.freshTest\)\)/.test(panel), 'auto run measures ALL codes, fresh:false + auto:true unless header Test');

// L-2065-2 the 2064 error: no forced prepare gate (negative control)
ok(!/prepareIfNeeded\(\{ force: true \}\)/.test(panel), 'NEGATIVE: forced bootstrap gate absent from ping path');
ok(/const verdict = await mozillaPrepareTracked\(\);/.test(panel),
  'non-forced prepare via tracked wrapper (donor off / fresh pass proceeds; 2066 GA M-1R flight tracking)');

// L-2065-3 Test delay / Stop + header button is a real fresh test
ok(/mozilla-test-delay/.test(panel) && /'Stop' : 'Test delay'/.test(panel), 'Test delay button becomes Stop while running');
ok(/paintMozillaLocations\(\{ freshTest: true \}\)/.test(app), 'header refresh-pings runs a fresh test, not a repaint');

// L-2065-4 Recommended/Fastest + chosen country + choose no-op
ok(/choiceRow\('', 'Recommended'/.test(panel) && /choiceRow\('fastest', 'Fastest'/.test(panel), 'Recommended/Fastest choice rows');
ok(/settingsCountry\(\)/.test(panel), 'chosen country read on load (arman settings proxy.country)');
ok(/mozillaChooseBusy !== null\) return Promise\.resolve\(\);/.test(panel), 'choose no-op while busy');
ok(/toLowerCase\(\) === String\(country\)\.toLowerCase\(\)\) return Promise\.resolve\(\);/.test(panel), 'choose no-op when already chosen');

// L-2065-5 single-flight supersede by run-id (negative: refusal note gone)
ok(/const runId = \+\+mozillaPingRunId;/.test(panel), 'run-id supersede');
ok(!/A ping run is already in progress/.test(panel), 'NEGATIVE: second-run refusal gone');
ok(/const runCurrent = \(\) => !runClosed && runId === mozillaPingRunId && paintCurrent\(\);/.test(panel) &&
   /if \(!runCurrent\(\) \|\| !rec \|\| !rec\.code\) return;/.test(panel),
  'late records of a superseded run dropped (2066 A-M2: run-id + paint epoch + run-closed)');

// L-2065-6 fresh flag reaches the wire shape
ok(/async pingLocations\(codes, onPing, opts\)/.test(ctrls), 'adapter pingLocations takes opts');
ok(/const fresh = !opts \|\| opts\.fresh !== false;/.test(ctrls), 'fresh defaults true (explicit), auto passes false');
ok(/const body = \{ codes: codes \|\| \[\], fresh, stream: true \};/.test(ctrls), 'wire body {codes, fresh, stream:true}');

// L-2065-7 settings route returns only proxy.country (privacy)
ok(/\['api', 'mozilla', 'settings'\]/.test(httpApi), 'host settings route exists');
ok(/return \{ proxy: \{ country \} \};/.test(httpApi), 'only proxy.country crosses to renderer');
ok(/settings: \(\) => call\('settings'\)/.test(ctrls), 'bridge settings verb');
ok(/async settingsCountry\(\)/.test(ctrls), 'adapter settingsCountry');

// L-2065-8 arman sort (unit, inner controller): answered ms asc,
// unanswered incl. failed last by name — failed NOT below unmeasured.
const sorted = MozillaArmanController.sortLocations([
  { code: 'US', name: 'United States', ping_ms: 0, ping_error: 'no answer' },
  { code: 'DE', name: 'Germany', ping_ms: 80 },
  { code: 'NL', name: 'Netherlands', ping_ms: 0 },
  { code: 'GB', name: 'United Kingdom', ping_ms: 40 },
]).map(l => l.code);
assert.deepStrictEqual(sorted, ['GB', 'DE', 'NL', 'US']);
ok(true, 'arman sort: answered by ms, unanswered+failed by name');
ok(!/p\.error \? 2 : 1/.test(ctrls), 'NEGATIVE: old failed-rank sort gone from controllers.js');

// L-2065-10 mobile (src2 build 2183) fetch_error: core emits it,
// panel shows it where the list is shown.
const dashApi = fs.readFileSync(path.join(ROOT, '..', 'core', 'internal', 'service', 'dashboard_api.go'), 'utf8');
const engineGo = fs.readFileSync(path.join(ROOT, '..', 'core', 'internal', 'service', 'engine.go'), 'utf8');
ok(/"fetch_error": fetchErr/.test(dashApi), 'core GET /api/locations emits fetch_error (mobile 2183)');
ok(/d\.locationsErr = err\.Error\(\)/.test(engineGo), 'refreshLocations records the fetch failure');
ok(/fetchErrorText = \(list && list\.fetch_error\)/.test(panel), 'panel reads fetch_error');
ok(/fetchErrorText \? '<div class="mozilla-ping-error">'/.test(panel), 'panel shows fetch_error line');


// --- BUILD 2065 F2c (adversarial2 Moz-1..4 + appearance2 A2-1/2/4/5) ---
const css = fs.readFileSync(path.join(ROOT, 'renderer', 'app.css'), 'utf8');
const httpApiSrc = httpApi;
const templates = fs.readFileSync(path.join(ROOT, 'renderer', 'templates.json'), 'utf8');
// Moz-1 empty list: fetch_error painted, sign-in only when known signed out
ok(/if \(!current\.length\) \{[\s\S]{0,1600}fetchErrorText \? '<div class="mozilla-ping-error">'/.test(panel),
  'Moz-1: empty list paints fetch_error instead of swallowing it');
ok(/signedIn === false\s*\n?\s*\? 'The core reports no locations yet — sign in first/.test(panel),
  'Moz-1: "sign in first" only when known signed out');
ok(!/panel\.innerHTML = '<div class="t"><div class="nm">Mozilla Locations<\/div>' \+\s*\n\s*'<div class="ds">The core reports no locations yet — sign in first/.test(panel),
  'NEGATIVE Moz-1: unconditional sign-in empty paint gone');
ok(/Refresh pings retries the fetch/.test(panel), 'Moz-1: header Refresh effect named on empty list');
// Moz-2 auto gate skips prepare; manual keeps it
ok(/if \(auto\) return;/.test(panel), 'Moz-2: auto-ping gate returns before prepare (no donor auto-start)');
ok(/await pingGate\(auto\)/.test(panel), 'Moz-2: runPing passes auto to the gate');
// Moz-3 unknown chosen
ok(/catch \{ return null; \}/.test(ctrls) && /typeof s\.proxy\.country !== 'string'\) return null;/.test(ctrls),
  'Moz-3: settingsCountry returns null on error/malformed');
ok(!/async settingsCountry\(\) \{[\s\S]{0,600}catch \{ return ''; \}/.test(ctrls),
  'NEGATIVE Moz-3: settings failure no longer fakes Recommended (\'\')');
ok(/let mozillaChosenCountry = null;/.test(app) && /chosenKnown/.test(panel),
  'Moz-3: panel treats null chosen as unknown (no marker)');
ok(/Chosen location could not be read from the core/.test(panel), 'Moz-3: unknown chosen is said in words');
// Moz-4 abort chain + busy + REC summary
ok(/mozillaPingAbort\.abort\(\)/.test(panel) && /signal: abort \? abort\.signal/.test(panel),
  'Moz-4: Stop/supersede aborts the renderer stream');
ok(/PING_STOPPED/.test(ctrls) && /stopSignal\.aborted/.test(ctrls),
  'Moz-4: aborted stream never batch-fallbacks (no restart behind pingMu)');
ok(/res\.on\('close', onClientClose\)/.test(httpApiSrc) && /cancelPing\(\)/.test(httpApiSrc),
  'Moz-4: host response close cancels the driver ping');
ok(!/req\.on\('close', onClientClose\)/.test(httpApiSrc),
  'NEGATIVE Moz-4: req close (fires on body-complete) does not cancel every ping');
ok(/Saving…/.test(panel) && /mozilla-choose-busy/.test(panel) && /aria-disabled/.test(panel),
  'Moz-4: choose-busy visual state (Saving… + dimmed + aria-disabled)');
ok(/const tested = new Set\(\(codes \|\| \[\]\)\.map\(c => String\(c\)\.toUpperCase\(\)\)\.filter\(c => c !== 'REC'\)\)/.test(panel) && /c !== 'REC'/.test(panel),
  'Moz-4: summary+progress exclude REC from the total (2066 A-M3: summary scoped to tested codes)');
ok(/Stopped — partial results shown/.test(panel), 'Moz-4: Stop summary is honest about partial results');
// A2-1/A2-4 CSS, A2-2 stale copy, A2-5 signed-out controls
ok(/\.mozilla-ping-progress\{[^}]*font-size:12\.5px[^}]*color:var\(--dim\)/.test(css),
  'A2-1: progress/summary line styled 12.5px dim');
ok(/\.mozilla-locations-panel > \.t \.ds\{[^}]*font-size:12\.5px/.test(css),
  'A2-4: empty-list message styled (not inherited 16px)');
ok(!/sign in first/.test(templates.split('"lantern"')[0].split('"mozilla"')[1] || ''),
  'NEGATIVE A2-2: template note no longer says sign in first');
ok(/staleNote\.remove\(\)/.test(panel), 'A2-2: static note removed when live panel paints');
ok(/paintMozillaSignedOutControls/.test(app) &&
   /mozillaAccountState === 'not-signed-in'/.test(app) &&
   /disableWithReason\(b, 'Sign in first/.test(app),
  'A2-5: known signed-out disables Refresh/Prepare/Sign out with reason');
ok(/btn\.classList\.remove\('dis'\); btn\.removeAttribute\('title'\);/.test(app) &&
   /if \(reenable && currentScreen === 'mozilla'\) wireChipbtns\(\);/.test(app),
  'F3 Moz3-1: Prepare/Sign out chips re-enable + rebind when fresh status is not signed-out');

// L-2065-9 donor-off + stale pass: non-forced prepare proceeds
// (the exact post-login state that errored on the owner's PC).
(async () => {
  const c = new MozillaArmanController({
    api: { status: async () => ({ pass_expires_at: 0, accounts: { total: 1 } }) },
    ensureCoreRunning: async () => {},
    getBootstrapChoice: () => 'off',
  });
  const v = await c.prepareIfNeeded();
  assert.strictEqual(v.status, 'proceed');
  ok(true, 'post-login donor-off stale-pass prepare proceeds to ping (no bootstrap error)');
  const vf = await c.prepareIfNeeded({ force: true });
  assert.strictEqual(vf.status, 'failed');
  ok(true, 'control: forced prepare still fails donor-off (why the gate was the bug)');
  // Moz-2 unit: concurrent prepares JOIN (donor started once, neither cancelled)
  let donorStarts = 0;
  const mkDonor = (ensureDelay) => new MozillaArmanController({
    api: {
      status: async () => ({ pass_expires_at: 0 }),
      prepareBootstrap: async () => ({ ok: true }),
    },
    ensureCoreRunning: async () => { if (ensureDelay) await new Promise(r => setTimeout(r, ensureDelay)); },
    getBootstrapChoice: () => 'v2ray',
    donorStart: async () => { donorStarts++; await new Promise(r => setTimeout(r, 30)); return { isUp: () => true }; },
    donorStop: async () => {},
    donorSocksAddress: () => '127.0.0.1:10808',
    tcpProbe: async () => true,
  });
  const cJoin = mkDonor(0);
  const [j1, j2] = await Promise.all([cJoin.prepareIfNeeded(), cJoin.prepareIfNeeded()]);
  assert.strictEqual(j1.status, 'proceed'); assert.strictEqual(j2.status, 'proceed');
  assert.strictEqual(donorStarts, 1);
  ok(true, 'Moz-2 unit: ping+connect prepares join one flight, donor started once, neither cancelled');
  // Moz-2 unit: force upgrade waits then RE-RUNS (donor-off: non-force proceeds, forced fails)
  const cForce = new MozillaArmanController({
    api: { status: async () => { await new Promise(r => setTimeout(r, 30)); return { pass_expires_at: 0 }; } },
    ensureCoreRunning: async () => {},
    getBootstrapChoice: () => 'off',
  });
  const [f1, f2] = await Promise.all([cForce.prepareIfNeeded(), cForce.prepareIfNeeded({ force: true })]);
  assert.strictEqual(f1.status, 'proceed'); assert.strictEqual(f2.status, 'failed');
  ok(true, 'Moz-2 unit: queued force re-runs forced after the flight (not join-success)');
  // Moz-2 unit: explicit cancel kills the flight AND the queued force
  donorStarts = 0;
  const cCancel = mkDonor(40);
  const p1 = cCancel.prepareIfNeeded();
  const p2 = cCancel.prepareIfNeeded({ force: true });
  cCancel.cancelPrepare();
  const [x1, x2] = await Promise.all([p1, p2]);
  assert.strictEqual(x1.status, 'cancelled'); assert.strictEqual(x2.status, 'cancelled');
  assert.strictEqual(donorStarts, 0);
  ok(true, 'Moz-2 unit: cancel epoch stops queued force starting a donor after Stop');
  // Moz-4 unit: real host abort — client abort cancels driver; normal end does not
  const { createHttpApi } = require(path.join(ROOT, 'host', 'http-api.js'));
  const os = require('node:os');
  let cancelCalls = 0; let mode = 'hang';
  let settingsConfig = null;
  const apiSrv = createHttpApi({
    rendererDir: path.join(ROOT, 'renderer'),
    portFilePath: path.join(os.tmpdir(), 'ember-f2c-' + process.pid + '.json'),
    mozillaValidate: () => ({}),
    mozillaDriverApi: async () => ({
      settings: async () => settingsConfig,
      pingLocationsLive: (codes, { onEvent }) => {
        onEvent({ code: 'DE', ping_ms: 42 });
        if (mode === 'done') return { promise: Promise.resolve({ pingedAt: null, measured: 1 }), cancel: () => { cancelCalls++; } };
        let rej; const promise = new Promise((_, r) => { rej = r; });
        return { promise, cancel: () => { cancelCalls++; rej(new Error('aborted')); } };
      },
    }),
  });
  const started = await apiSrv.start();
  try {
    const base = 'http://127.0.0.1:' + started.port;
    const idx = await (await fetch(base + '/')).text();
    const tok = /window\.__EMBER_API_TOKEN__\s*=\s*"([0-9a-f]+)"/.exec(idx)[1];
    const post = (signal) => fetch(base + '/api/mozilla/dashboard-stream', {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', 'x-ember-api-token': tok, origin: base, connection: 'close' },
      body: JSON.stringify({ method: 'POST', path: '/api/locations/ping', body: { codes: ['DE'], fresh: true, stream: true }, timeoutMs: 30000 }),
    });
    const ac = new AbortController();
    const res1 = await post(ac.signal);
    const reader = res1.body.getReader();
    await reader.read(); // first streamed record lands
    ac.abort();
    try { await reader.cancel(); } catch {}
    await new Promise(r => setTimeout(r, 300));
    assert.strictEqual(cancelCalls, 1);
    ok(true, 'Moz-4 unit: renderer abort mid-stream cancels the driver ping at the host');
    mode = 'done'; cancelCalls = 0;
    const res2 = await post(undefined);
    await res2.text();
    await new Promise(r => setTimeout(r, 200));
    assert.strictEqual(cancelCalls, 0);
    ok(true, 'NEGATIVE Moz-4 unit: normal completion does not cancel a finished ping');
    // BUILD 2066 A-M1 unit: host settings route — explicit ''
    // Recommended / 'fastest' / code pass; missing/malformed
    // country refuses by name (Moz-3 unknown at the host
    // layer), never maps to '' Recommended. Only
    // proxy.country crosses (a secret beside it stays host-side).
    const postSettings = async () => {
      const r = await fetch(base + '/api/mozilla/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ember-api-token': tok, origin: base, connection: 'close' },
        body: '{}',
      });
      return r.json();
    };
    for (const [cfg, want] of [
        [{ proxy: { country: '', relaySecret: 'SENTINEL' } }, ''],
        [{ proxy: { country: 'fastest' } }, 'fastest'],
        [{ proxy: { country: 'DE' } }, 'DE'],
        [{ proxy: { country: 'de' } }, 'de'],
        [{ proxy: { country: 'REC' } }, ''],
        [{ proxy: { country: 'recommended' } }, '']]) {
      settingsConfig = cfg;
      const env = await postSettings();
      assert.strictEqual(env.ok, true, JSON.stringify(env));
      assert.deepStrictEqual(env.result.json, { proxy: { country: want } });
      assert.ok(!JSON.stringify(env).includes('SENTINEL'));
    }
    ok(true, 'A-M1 unit: explicit Recommended/fastest/code pass, only proxy.country crosses');
    for (const cfg of [null, undefined, {}, { proxy: null }, { proxy: {} },
        { proxy: { country: null } }, { proxy: { country: 42 } },
        { proxy: { country: ['DE'] } }, { proxy: { country: ' ' } },
        { proxy: { country: ' DE ' } }, { proxy: { country: 'D' } },
        { proxy: { country: 'DEU' } }, { proxy: { country: 'Germany' } }]) {
      settingsConfig = cfg;
      const env = await postSettings();
      assert.strictEqual(env.ok, false, JSON.stringify({ cfg, env }));
      assert.match(String(env.error),
        /proxy\.country is missing or malformed.*Moz-3.*not Recommended/);
    }
    ok(true, 'A-M1 unit: missing/malformed country refuses named, never fakes Recommended');
  } finally { await apiSrv.stop(); }
  console.log('\nALL', n, 'CHECKS PASS');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
