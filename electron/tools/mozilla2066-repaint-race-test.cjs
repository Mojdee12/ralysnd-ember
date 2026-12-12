'use strict';
/**
 * BUILD 2066 worker A regression locks — strict-analysis A-M2
 * (Medium) + A-M3 (Low), Mozilla locations panel.
 *
 * A-M2: an empty-list / fetch-error repaint, or sign-out, during
 * an in-flight ping did not supersede the run; late streamed
 * records + the run's finally resurrected old clickable rows and
 * the summary over the empty/error/signed-out state. Fix: paint
 * generation epoch + supersede on repaint/sign-out.
 * A-M3: duplicate records pushed progress done>total; per-row
 * ping summary counted all locations; a transient guardianStatus
 * failure painted "core is unreachable" over a healthy list.
 *
 * Behavioural: the REAL paintMozillaLocations/mozillaSignOut
 * region is extracted from renderer/app.js and driven under a
 * fake DOM + stub CTRLS. Negative controls at the end re-run key
 * scenarios against mutated source (guard removed) and assert
 * the bug resurrects — proving each lock can actually fail.
 * Run: node electron/tools/mozilla2066-repaint-race-test.cjs
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'renderer', 'app.js'), 'utf8');

let n = 0;
const ok = (cond, msg) => { n++; assert.ok(cond, msg); console.log('ok', n, '-', msg); };
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setImmediate(r)); };

// --- extract the real panel region ---
const regionStart = app.indexOf('let mozillaPingInFlight');
const regionEnd = app.indexOf('async function mozillaPrepare', regionStart);
assert.ok(regionStart > 0 && regionEnd > regionStart, 'panel region located');
const region = app.slice(regionStart, regionEnd);

// --- source locks (shape) ---
ok(/let mozillaLocationsPaintGen = 0;/.test(region), 'A-M2: paint generation epoch exists');
ok(/const paintGen = \+\+mozillaLocationsPaintGen;\s*\n\s*supersedeMozillaPing\(\);/.test(region),
  'A-M2: every repaint bumps the epoch and supersedes the in-flight ping');
ok(/const paintRows = \(\) => \{[\s\S]{0,400}if \(!paintCurrent\(\)\) return;/.test(region),
  'A-M2: paintRows refuses a superseded paint closure');
ok(/if \(runId === mozillaPingRunId && paintCurrent\(\)\)/.test(region),
  'A-M2: run finally repaints only for the current paint');
ok(/async function mozillaSignOut\(\) \{[\s\S]{0,900}supersedeMozillaPing\(\);[\s\S]{0,200}CTRLS\.mozilla\.signOut\(\)/.test(region),
  'A-M2: sign-out supersedes the ping before the sign-out round-trip');
ok(/if \(!pending\.delete\(code\)\) return;/.test(region),
  'A-M3: only a still-pending code counts (duplicates/phantoms dropped)');
ok(/Math\.min\(doneCount, totalCount\)/.test(region), 'A-M3: progress display clamped to the total');
ok(/const tested = new Set\(/.test(region) && /tested\.size \+ ' locations answered\.'/.test(region),
  'A-M3: summary denominator is the tested set, not all locations');
ok(/\(accountKnown && stale\)/.test(region) && /e\.mozillaCoreUnreachable/.test(region),
  'A-M3: auto-ping needs a known account; auto gate-unreachable is swallowed');

// --- behavioural harness ---
function makeHarness(src) {
  const panel = {
    id: '', className: '', _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = String(v); },
    querySelector(sel) { return sel === '.mozilla-test-delay' ? testBtn : null; },
    querySelectorAll(sel) { return sel === '.mozilla-ping-one' ? [chip] : []; },
  };
  const testBtn = { onclick: null, style: {} };
  const chip = { dataset: { code: 'DE' }, onclick: null, style: {} };
  let panelAttached = false;
  const rowsHost = {
    querySelector: () => null,
    appendChild: () => { panelAttached = true; },
  };
  const state = {
    locationsQueue: [], guardianQueue: [],
    locationsCalls: 0, guardianCalls: 0, pingCalls: [],
    signOutImpl: async () => 1, signOutSawAborted: null,
    paintErrors: [], notes: [],
  };
  const dequeue = (queue, fallback) => {
    const item = queue.length ? queue.shift() : fallback;
    if (item instanceof Error) throw item;
    return typeof item === 'function' ? item() : item;
  };
  const account = { active_account: { email: 'a@example.com' }, accounts: { total: 1 } };
  const CTRLS = { mozilla: {
    locations: async () => { state.locationsCalls++; return dequeue(state.locationsQueue, { locations: [] }); },
    settingsCountry: async () => '',
    guardianStatus: async () => { state.guardianCalls++; return dequeue(state.guardianQueue, account); },
    prepareIfNeeded: async () => ({ verdict: 'proceed' }),
    pingLocations: (codes, onRec, opts) => new Promise((resolve, reject) => {
      state.pingCalls.push({ codes, onRec, opts, resolve, reject });
    }),
    signOut: async () => {
      const live = state.pingCalls[state.pingCalls.length - 1];
      state.signOutSawAborted = !!(live && live.opts && live.opts.signal && live.opts.signal.aborted);
      return state.signOutImpl();
    },
    setLocation: async () => {},
  } };
  const sandbox = {
    console, AbortController, setTimeout, clearTimeout,
    currentScreen: 'mozilla',
    document: {
      querySelector: sel => (sel === '#mozilla-servers-live' ? rowsHost : null),
      getElementById: id => (id === 'mozilla-locations' && panelAttached ? panel : null),
      createElement: () => panel,
    },
    esc: s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;'),
    CTRLS,
    window: { EmberControllers: {
      mozillaLocationPing: loc => ({ ms: (loc && loc.ping_ms) || 0, error: (loc && loc.ping_error) || '' }),
      sortMozillaLocationsByPing: list => [...list].sort((a, b) => String(a.name).localeCompare(String(b.name))),
    } },
    showSvcNote: m => state.notes.push(m),
    showSvcError: () => {},
    paintMozillaError: e => state.paintErrors.push(String((e && e.message) || e)),
    paintMozillaAccount: async () => {},
    engineState: new Map(),
    isConnectedWord: () => false,
    openExternalUrl: async () => true,
  };
  vm.createContext(sandbox);
  const api = vm.runInContext(src + '\n;({ paintMozillaLocations, mozillaSignOut });', sandbox);
  return { ...api, panel, testBtn, chip, state, account };
}
const loc = (code, name, ping_ms) => ({ code, name, city: name, ping_ms: ping_ms || 0 });
const listOf = (locs, pingedAt) => ({ locations: locs, fetch_error: '', pinged_at: pingedAt || null });
const freshNow = () => new Date().toISOString();

/* Start a harness with DE+NL loaded and an auto-ping in flight
 * (stale figures, signed in — the arman page-open flow). */
async function pingInFlight(src) {
  const h = makeHarness(src || region);
  h.state.locationsQueue.push(listOf([loc('REC', 'Recommended'), loc('DE', 'Germany'), loc('NL', 'Netherlands')]));
  await h.paintMozillaLocations();
  await flush();
  assert.strictEqual(h.state.pingCalls.length, 1, 'auto-ping started');
  return h;
}

(async () => {
  // ===== A-M2: empty-list repaint supersedes the run =====
  {
    const h = await pingInFlight();
    const run = h.state.pingCalls[0];
    run.onRec({ code: 'DE', ping_ms: 40 });
    ok(h.panel.innerHTML.includes('mozilla-location-row'), 'A-M2 setup: rows painted, ping in flight');
    h.state.locationsQueue.push({ locations: [], fetch_error: 'list fetch failed', pinged_at: null });
    await h.paintMozillaLocations({ freshTest: true }); // header Refresh during ping
    await flush();
    ok(run.opts.signal.aborted === true, 'A-M2: empty repaint aborts the in-flight stream');
    ok(h.panel.innerHTML.includes('could not be loaded') && !h.panel.innerHTML.includes('mozilla-location-row'),
      'A-M2: empty/error state painted, no rows');
    const emptyHtml = h.panel.innerHTML;
    run.onRec({ code: 'NL', ping_ms: 55 }); // late record
    run.resolve();
    await flush();
    ok(h.panel.innerHTML === emptyHtml, 'A-M2: late record + run finally do not resurrect rows over empty state');
    ok(!h.panel.innerHTML.includes('locations answered'), 'A-M2: no stale summary over empty state');
  }

  // ===== A-M2: fetch-error repaint supersedes the run =====
  {
    const h = await pingInFlight();
    const run = h.state.pingCalls[0];
    h.state.locationsQueue.push(new Error('core exploded'));
    await h.paintMozillaLocations({ freshTest: true });
    await flush();
    ok(h.panel.innerHTML.includes('The core did not answer'), 'A-M2: error state painted');
    const errHtml = h.panel.innerHTML;
    run.onRec({ code: 'DE', ping_ms: 40 });
    run.resolve();
    await flush();
    ok(h.panel.innerHTML === errHtml && !h.panel.innerHTML.includes('mozilla-location-row'),
      'A-M2: late record + finally do not resurrect rows over error state');
  }

  // ===== A-M2: sign-out during ping =====
  {
    const h = await pingInFlight();
    const run = h.state.pingCalls[0];
    run.onRec({ code: 'DE', ping_ms: 40 });
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push({ active_account: null, accounts: { total: 0 } });
    await h.mozillaSignOut();
    await flush();
    ok(h.state.signOutSawAborted === true, 'A-M2: ping aborted before the sign-out round-trip');
    ok(h.panel.innerHTML.includes('sign in first') && !h.panel.innerHTML.includes('mozilla-location-row'),
      'A-M2: signed-out empty state painted');
    const outHtml = h.panel.innerHTML;
    run.onRec({ code: 'NL', ping_ms: 55 });
    run.resolve();
    await flush();
    ok(h.panel.innerHTML === outHtml, 'A-M2: late record + finally do not resurrect rows after sign-out');
  }

  // ===== A-M2: sign-out failure repaints honestly =====
  {
    const h = await pingInFlight();
    const run = h.state.pingCalls[0];
    h.state.signOutImpl = async () => { throw new Error('delete failed'); };
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await assert.rejects(h.mozillaSignOut(), /delete failed/);
    await flush();
    ok(run.opts.signal.aborted === true, 'A-M2: failed sign-out still cancelled the ping first');
    ok(h.panel.innerHTML.includes('Test delay') && !h.panel.innerHTML.includes('>Stop<'),
      'A-M2: failed sign-out repaint shows Test delay, not a lying Stop');
    ok(h.panel.innerHTML.includes('mozilla-location-row'), 'A-M2: failed sign-out repaint keeps the honest list');
  }

  // ===== A-M2: stale panel handler cannot start a zombie run =====
  {
    const h = await pingInFlight();
    const staleStop = h.testBtn.onclick; // old closure's Stop handler
    h.state.locationsQueue.push({ locations: [], fetch_error: 'gone', pinged_at: null });
    await h.paintMozillaLocations({ freshTest: true });
    await flush();
    const locCalls = h.state.locationsCalls;
    h.state.locationsQueue.push({ locations: [], fetch_error: 'gone', pinged_at: null });
    h.state.guardianQueue.push({ active_account: null, accounts: { total: 0 } });
    staleStop();
    await flush();
    ok(h.state.locationsCalls > locCalls, 'A-M2: stale Stop handler re-runs the repaint (real effect, not dead)');
    ok(h.state.pingCalls.length === 1, 'A-M2: stale handler starts no zombie ping run');
    ok(!h.panel.innerHTML.includes('mozilla-location-row'), 'A-M2: stale handler paints no old rows');
  }

  // ===== A-M2: record queued after run end is dropped =====
  {
    const h = await pingInFlight();
    const run = h.state.pingCalls[0];
    run.onRec({ code: 'DE', ping_ms: 40 });
    run.onRec({ code: 'NL', ping_ms: 60 });
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    run.resolve();
    await flush();
    ok(h.panel.innerHTML.includes('2 of 2 locations answered.'), 'normal flow: auto-ping summary after completion');
    const doneHtml = h.panel.innerHTML;
    run.onRec({ code: 'DE', ping_ms: 999 }); // queued behind stream end
    await flush();
    ok(h.panel.innerHTML === doneHtml, 'A-M2: post-completion record cannot repaint or recount');
  }

  // ===== A-M3: duplicate / phantom records =====
  {
    const h = makeHarness(region);
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany'), loc('NL', 'Netherlands')], freshNow()));
    await h.paintMozillaLocations();
    await flush();
    ok(h.state.pingCalls.length === 0, 'normal flow: fresh figures, no auto-ping');
    h.testBtn.onclick(); // Test delay
    await flush();
    assert.strictEqual(h.state.pingCalls.length, 1, 'manual test started');
    const run = h.state.pingCalls[0];
    run.onRec({ code: 'DE', ping_ms: 40 });
    run.onRec({ code: 'DE', ping_ms: 999 }); // duplicate
    run.onRec({ code: 'DE', ping_ms: 888 }); // duplicate
    run.onRec({ code: 'XX', ping_ms: 1 });   // never requested
    ok(h.panel.innerHTML.includes('Testing delay 1/2'), 'A-M3: duplicates do not advance progress past the truth');
    ok(h.panel.innerHTML.includes('40 ms') && !h.panel.innerHTML.includes('999 ms'),
      'A-M3: duplicate record does not overwrite the first answer');
    ok(!h.panel.innerHTML.includes('data-code="XX"'), 'A-M3: unrequested code adds no phantom row');
    run.onRec({ code: 'NL', ping_ms: 60 });
    ok(h.panel.innerHTML.includes('Testing delay 2/2'), 'A-M3: progress reaches exactly the total');
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    run.resolve();
    await flush();
    ok(h.panel.innerHTML.includes('2 of 2 locations answered.'), 'A-M3: all-run summary counts the tested set');
  }

  // ===== A-M3: per-row summary scope =====
  {
    const h = makeHarness(region);
    h.state.locationsQueue.push(listOf(
      [loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60), loc('US', 'United States')], freshNow()));
    await h.paintMozillaLocations();
    await flush();
    h.chip.onclick({ stopPropagation() {} }); // per-row Ping DE
    await flush();
    assert.strictEqual(h.state.pingCalls.length, 1, 'per-row ping started');
    assert.strictEqual(h.state.pingCalls[0].codes.join(','), 'DE');
    const run = h.state.pingCalls[0];
    run.onRec({ code: 'DE', ping_ms: 41 });
    h.state.locationsQueue.push(listOf(
      [loc('DE', 'Germany', 41), loc('NL', 'Netherlands', 60), loc('US', 'United States')], freshNow()));
    run.resolve();
    await flush();
    ok(h.panel.innerHTML.includes('1 of 1 locations answered.'),
      'A-M3: per-row summary counts only the tested row (not 2 of 3 over all locations)');
  }

  // ===== A-M3: transient guardianStatus failure, auto path =====
  {
    const h = makeHarness(region);
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)])); // stale
    h.state.guardianQueue.push(new Error('status blip'));
    await h.paintMozillaLocations();
    await flush();
    ok(h.state.pingCalls.length === 0, 'A-M3: unknown account state starts no auto-ping');
    ok(h.panel.innerHTML.includes('mozilla-location-row') && !h.panel.innerHTML.includes('core is unreachable'),
      'A-M3: healthy list stands, no "core is unreachable" banner');
    ok(h.state.paintErrors.length === 0, 'A-M3: no error painted for the transient status failure');
    // Manual header test with status still failing: honest banner.
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)]));
    h.state.guardianQueue.push(new Error('status blip')); // load read
    h.state.guardianQueue.push(new Error('status blip')); // gate read
    await h.paintMozillaLocations({ freshTest: true });
    await flush();
    ok(h.panel.innerHTML.includes('core is unreachable'),
      'A-M3: manual fresh test still surfaces core-unreachable honestly');
    ok(h.panel.innerHTML.includes('Test delay'), 'A-M3: manual failure leaves Test delay live, not stuck Stop');
  }

  // ===== A-M3: status ok at load, blip at the auto gate =====
  {
    const h = makeHarness(region);
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)])); // stale
    h.state.guardianQueue.push(h.account);            // load read ok
    h.state.guardianQueue.push(new Error('gate blip')); // gate read fails
    await h.paintMozillaLocations();
    await flush();
    ok(h.state.pingCalls.length === 0, 'A-M3: gate blip stops the auto run before the stream');
    ok(h.panel.innerHTML.includes('mozilla-location-row') && !h.panel.innerHTML.includes('core is unreachable'),
      'A-M3: auto gate blip paints no banner over the healthy list');
    ok(h.panel.innerHTML.includes('Test delay') && h.state.paintErrors.length === 0,
      'A-M3: auto gate blip leaves Test delay live and paints no error');
  }

  // ===== Negative controls: removing each guard must fail =====
  const mutate = (src, from, to, label) => {
    assert.ok(src.includes(from), 'mutation anchor present: ' + label);
    return src.replace(from, to);
  };
  { // A-M2 epoch+supersede removed -> resurrection returns
    let mut = mutate(region, 'const paintGen = ++mozillaLocationsPaintGen;',
      'const paintGen = mozillaLocationsPaintGen;', 'epoch bump');
    mut = mutate(mut, 'supersedeMozillaPing();\n  const paintCurrent',
      'const paintCurrent', 'repaint supersede');
    const h = await pingInFlight(mut);
    const run = h.state.pingCalls[0];
    h.state.locationsQueue.push({ locations: [], fetch_error: 'list fetch failed', pinged_at: null });
    await h.paintMozillaLocations({ freshTest: true });
    await flush();
    run.onRec({ code: 'NL', ping_ms: 55 });
    run.resolve();
    await flush();
    ok(h.panel.innerHTML.includes('mozilla-location-row'),
      'NEGATIVE CONTROL A-M2: without epoch+supersede, late records resurrect rows (lock detects it)');
  }
  { // A-M2 sign-out supersede removed -> record paints mid-sign-out
    const mut = mutate(region, 'supersedeMozillaPing();\n  let removed;',
      'let removed;', 'sign-out supersede');
    const h = await pingInFlight(mut);
    const run = h.state.pingCalls[0];
    let releaseSignOut;
    h.state.signOutImpl = () => new Promise(r => { releaseSignOut = r; });
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push({ active_account: null, accounts: { total: 0 } });
    const signingOut = h.mozillaSignOut();
    await flush();
    run.onRec({ code: 'DE', ping_ms: 777 });
    ok(h.panel.innerHTML.includes('777 ms'),
      'NEGATIVE CONTROL A-M2: without sign-out supersede, records paint during sign-out (lock detects it)');
    releaseSignOut(1);
    await signingOut;
    await flush();
  }
  { // A-M3 pending guard removed -> duplicate overwrites + phantom row
    const mut = mutate(region, 'if (!pending.delete(code)) return;',
      'pending.delete(code);', 'pending guard');
    const h = makeHarness(mut);
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany'), loc('NL', 'Netherlands')], freshNow()));
    await h.paintMozillaLocations();
    await flush();
    h.testBtn.onclick();
    await flush();
    const run = h.state.pingCalls[0];
    run.onRec({ code: 'DE', ping_ms: 40 });
    run.onRec({ code: 'DE', ping_ms: 999 });
    run.onRec({ code: 'XX', ping_ms: 1 });
    ok(h.panel.innerHTML.includes('999 ms') && h.panel.innerHTML.includes('data-code="XX"'),
      'NEGATIVE CONTROL A-M3: without pending guard, duplicates/phantoms land (lock detects it)');
  }
  { // A-M3 summary scope removed -> per-row numerator overstates
    const mut = mutate(region,
      "current.filter(l => !isRec(l) && tested.has(String(l.code || '').toUpperCase()) &&",
      'current.filter(l => !isRec(l) &&', 'summary scope');
    const h = makeHarness(mut);
    h.state.locationsQueue.push(listOf(
      [loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60), loc('US', 'United States')], freshNow()));
    await h.paintMozillaLocations();
    await flush();
    h.chip.onclick({ stopPropagation() {} });
    await flush();
    const run = h.state.pingCalls[0];
    run.onRec({ code: 'DE', ping_ms: 41 });
    h.state.locationsQueue.push(listOf(
      [loc('DE', 'Germany', 41), loc('NL', 'Netherlands', 60), loc('US', 'United States')], freshNow()));
    run.resolve();
    await flush();
    ok(h.panel.innerHTML.includes('2 of 1 locations answered.'),
      'NEGATIVE CONTROL A-M3: without tested-set scope, per-row summary overstates (lock detects it)');
  }
  { // A-M3 known-account gate removed -> auto run enters the gate
    const mut = mutate(region, '(accountKnown && stale)', '(stale)', 'known-account gate');
    const h = makeHarness(mut);
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)]));
    h.state.guardianQueue.push(new Error('status blip')); // load
    h.state.guardianQueue.push(new Error('status blip')); // gate (only if auto runs)
    await h.paintMozillaLocations();
    await flush();
    ok(h.state.guardianCalls === 2,
      'NEGATIVE CONTROL A-M3: without known-account gate, auto run hits the gate on unknown state (lock detects it)');
  }

  console.log('\nALL', n, 'CHECKS PASS');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
