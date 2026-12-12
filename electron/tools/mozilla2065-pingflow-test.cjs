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
ok(/if \(!noAccounts && \(stale \|\| \(opts && opts\.freshTest\)\)\)/.test(panel), 'auto-test gated on account only');
ok(/runPing\(current\.map\(l => l\.code\)\.filter\(Boolean\), !!\(opts && opts\.freshTest\)\)/.test(panel), 'auto run measures ALL codes, fresh:false unless header Test');

// L-2065-2 the 2064 error: no forced prepare gate (negative control)
ok(!/prepareIfNeeded\(\{ force: true \}\)/.test(panel), 'NEGATIVE: forced bootstrap gate absent from ping path');
ok(/const verdict = await CTRLS\.mozilla\.prepareIfNeeded\(\);/.test(panel), 'non-forced prepareIfNeeded (donor off / fresh pass proceeds)');

// L-2065-3 Test delay / Stop + header button is a real fresh test
ok(/mozilla-test-delay/.test(panel) && /'Stop' : 'Test delay'/.test(panel), 'Test delay button becomes Stop while running');
ok(/paintMozillaLocations\(\{ freshTest: true \}\)/.test(app), 'header refresh-pings runs a fresh test, not a repaint');

// L-2065-4 Recommended/Fastest + chosen country + choose no-op
ok(/choiceRow\('', 'Recommended'/.test(panel) && /choiceRow\('fastest', 'Fastest'/.test(panel), 'Recommended/Fastest choice rows');
ok(/settingsCountry\(\)/.test(panel), 'chosen country read on load (arman settings proxy.country)');
ok(/mozillaChooseBusy !== null\) return;/.test(panel), 'choose no-op while busy');
ok(/toLowerCase\(\) === String\(country\)\.toLowerCase\(\)\) return;/.test(panel), 'choose no-op when already chosen');

// L-2065-5 single-flight supersede by run-id (negative: refusal note gone)
ok(/const runId = \+\+mozillaPingRunId;/.test(panel), 'run-id supersede');
ok(!/A ping run is already in progress/.test(panel), 'NEGATIVE: second-run refusal gone');
ok(/if \(runId !== mozillaPingRunId\) return;/.test(panel), 'late records of a superseded run dropped');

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
  console.log('\nALL', n, 'CHECKS PASS');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
