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
 *
 * BUILD 2066 FB extends this suite with adversarial M-1 (sign-out
 * window: epoch bump + disabled/guarded panel, single-flight,
 * choose cannot race deletion), L-2 (stale-handler intent
 * preserved; stale Stop never resurrects auto-ping), L-3
 * (choose-save finally must not supersede/downgrade a newer
 * fresh ping) and L-4 (summary dedupes fresh-list codes).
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
ok(/mozillaSigningOut = true;\s*\n\s*mozillaLocationsPaintGen\+\+;[\s\S]{0,300}supersedeMozillaPing\(\);[\s\S]{0,400}CTRLS\.mozilla\.signOut\(\)/.test(region),
  'M-1: sign-out sets the guard flag, bumps the paint epoch and supersedes the ping before the delete');
ok(/if \(mozillaSignOutFlight\) return mozillaSignOutFlight;/.test(region),
  'M-1: sign-out is single-flight (second tap joins, never double-fires)');
ok(/if \(mozillaChooseFlight\) await mozillaChooseFlight\.catch\(\(\) => \{\}\);\s*\n\s*removed = await CTRLS\.mozilla\.signOut\(\);/.test(region),
  'M-1: an issued choose save settles before the account delete');
ok(/if \(mozillaSigningOut\) return;/.test(region) &&
   /if \(mozillaSigningOut\) return Promise\.resolve\(\);/.test(region),
  'M-1: panel handlers refuse while sign-out is in flight');
ok(/mozillaIntentForCurrentPaint\(\)/.test(region) && /takeMozillaIntent\(paintGen\)/.test(region),
  'L-2: stale-handler intent is recorded against, and consumed once by, the in-flight paint');
ok(/intent\.stop = true;/.test(region) && /Stopped — no new measurement was started\./.test(region),
  'L-2: stale Stop records a stop intent instead of plain-repainting into an auto-ping');
ok(/else if \(mozillaLatestPaintRows\) mozillaLatestPaintRows\(\);/.test(region) &&
   !/else paintMozillaLocations\(\)\.catch/.test(region),
  'L-3: choose finally refreshes the marker in place, never a superseding repaint');
ok(/mozillaChosenWriteGen === chosenWriteGenAtStart/.test(region),
  'L-3: a settings read older than a landed save cannot overwrite the chosen country');
ok(/const answeredCodes = new Set\(\);/.test(region) &&
   /answeredCodes\.size \+ ' of ' \+ tested\.size/.test(region),
  'L-4: summary counts answered codes, not duplicate fresh-list rows');
ok(/if \(!pending\.delete\(code\)\) return;/.test(region),
  'A-M3: only a still-pending code counts (duplicates/phantoms dropped)');
ok(/Math\.min\(doneCount, totalCount\)/.test(region), 'A-M3: progress display clamped to the total');
ok(/const tested = new Set\(/.test(region) && /tested\.size \+ ' locations answered\.'/.test(region),
  'A-M3: summary denominator is the tested set, not all locations');
ok(/\(accountKnown && stale\)/.test(region) && /e\.mozillaCoreUnreachable/.test(region),
  'A-M3: auto-ping needs a known account; auto gate-unreachable is swallowed');

// --- behavioural harness ---
function makeHarness(src) {
  const panelClasses = new Set();
  const panelAttrs = {};
  const panel = {
    id: '', className: '', _html: '', style: {},
    classList: {
      toggle: (c, on) => { if (on) panelClasses.add(c); else panelClasses.delete(c); },
      contains: c => panelClasses.has(c),
    },
    setAttribute: (k, v) => { panelAttrs[k] = v; },
    removeAttribute: k => { delete panelAttrs[k]; },
    getAttribute: k => (k in panelAttrs ? panelAttrs[k] : null),
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = String(v); },
    querySelector(sel) { return sel === '.mozilla-test-delay' ? testBtn : null; },
    querySelectorAll(sel) {
      if (sel === '.mozilla-ping-one') return [chip];
      if (sel === '.mozilla-choice-row') return [recRow, fastestRow];
      if (sel.includes('.mozilla-location-row')) return [deRow, nlRow];
      return [];
    },
  };
  const testBtn = { onclick: null, style: {} };
  const chip = { dataset: { code: 'DE' }, onclick: null, style: {} };
  const recRow = { dataset: { country: '' }, onclick: null, style: {} };
  const fastestRow = { dataset: { country: 'fastest' }, onclick: null, style: {} };
  const deRow = { dataset: { code: 'DE' }, onclick: null, style: {} };
  const nlRow = { dataset: { code: 'NL' }, onclick: null, style: {} };
  let panelAttached = false;
  const rowsHost = {
    querySelector: () => null,
    appendChild: () => { panelAttached = true; },
  };
  const state = {
    locationsQueue: [], guardianQueue: [], settingsQueue: [],
    locationsCalls: 0, guardianCalls: 0, pingCalls: [],
    signOutImpl: async () => 1, signOutSawAborted: null, signOutCalls: 0,
    setLocationImpl: async () => {}, setLocationCalls: [], order: [],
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
    settingsCountry: async () => dequeue(state.settingsQueue, ''),
    guardianStatus: async () => { state.guardianCalls++; return dequeue(state.guardianQueue, account); },
    prepareIfNeeded: async () => ({ verdict: 'proceed' }),
    pingLocations: (codes, onRec, opts) => new Promise((resolve, reject) => {
      state.pingCalls.push({ codes, onRec, opts, resolve, reject });
    }),
    signOut: async () => {
      state.signOutCalls++;
      state.order.push('signOut');
      const live = state.pingCalls[state.pingCalls.length - 1];
      state.signOutSawAborted = !!(live && live.opts && live.opts.signal && live.opts.signal.aborted);
      return state.signOutImpl();
    },
    setLocation: async country => {
      state.setLocationCalls.push(country);
      state.order.push('setLocation:' + country);
      return state.setLocationImpl(country);
    },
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
  return { ...api, panel, testBtn, chip, recRow, fastestRow, deRow, nlRow, state, account };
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
    staleStop();
    await flush();
    /* BUILD 2066 FB (L-2) supersedes the old A-M2 expectation:
     * a stale Stop must NOT plain-repaint (that resurrects an
     * auto-ping when figures are stale). It records a stop
     * intent for the in-flight paint; with that paint already
     * settled on the empty state there is nothing to stop and
     * nothing repaints. */
    ok(h.state.locationsCalls === locCalls, 'L-2: stale Stop does not plain-repaint (no auto-ping resurrection)');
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

  // ===== BUILD 2066 FB: M-1 / L-2 / L-3 / L-4 =====
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
  /* Fresh figures loaded, signed in, no ping running. */
  async function freshList(src) {
    const h = makeHarness(src || region);
    h.state.locationsQueue.push(listOf(
      [loc('REC', 'Recommended'), loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await h.paintMozillaLocations();
    await flush();
    assert.strictEqual(h.state.pingCalls.length, 0, 'fresh figures: no auto-ping');
    return h;
  }
  const signedOutStatus = { active_account: null, accounts: { total: 0 } };

  // ===== M-1: sign-out window guards/disables the panel =====
  {
    const h = await freshList();
    const gate = deferred();
    h.state.signOutImpl = () => gate.promise;
    const signingOut = h.mozillaSignOut();
    await flush();
    ok(h.state.signOutCalls === 1, 'M-1 setup: delete round-trip in flight');
    ok(h.panel.classList.contains('dis') && h.panel.getAttribute('aria-disabled') === 'true' &&
       h.panel.style.pointerEvents === 'none',
      'M-1: panel visibly disabled during sign-out');
    const locCalls = h.state.locationsCalls;
    h.testBtn.onclick();                       // Test delay
    h.chip.onclick({ stopPropagation() {} });  // per-row Ping
    h.deRow.onclick();                         // choose DE
    h.fastestRow.onclick();                    // choose Fastest
    await h.paintMozillaLocations({ freshTest: true }); // header Refresh
    await flush();
    ok(h.state.pingCalls.length === 0, 'M-1: Test/Ping handlers start no ping during sign-out');
    ok(h.state.setLocationCalls.length === 0, 'M-1: choose cannot issue setLocation racing the delete');
    ok(h.state.locationsCalls === locCalls, 'M-1: no repaint fetch runs during sign-out');
    const second = h.mozillaSignOut();         // double tap joins
    await flush();
    ok(h.state.signOutCalls === 1, 'M-1: second Sign out tap joins the flight, no double delete');
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push(signedOutStatus);
    gate.resolve(1);
    await signingOut;
    await second;
    await flush();
    ok(h.panel.innerHTML.includes('sign in first') && !h.panel.innerHTML.includes('mozilla-location-row'),
      'M-1: signed-out state painted after the delete');
    ok(!h.panel.classList.contains('dis') && h.panel.getAttribute('aria-disabled') === null &&
       h.panel.style.pointerEvents === '',
      'M-1: panel re-enabled by the post-sign-out repaint');
    ok(h.state.pingCalls.length === 0 && h.state.setLocationCalls.length === 0,
      'M-1: taps during sign-out never resurrect after it');
  }

  // ===== M-1: choose issued before sign-out settles first =====
  {
    const h = await freshList();
    const save = deferred();
    h.state.setLocationImpl = () => save.promise;
    h.deRow.onclick(); // choose DE, save in flight
    await flush();
    assert.deepStrictEqual(h.state.setLocationCalls, ['DE']);
    const gate = deferred();
    h.state.signOutImpl = () => gate.promise;
    const signingOut = h.mozillaSignOut();
    await flush();
    ok(h.state.signOutCalls === 0, 'M-1: delete waits for the issued choose save to settle');
    h.nlRow.onclick(); // guarded during the window
    await flush();
    ok(h.state.setLocationCalls.length === 1, 'M-1: no second choose issues during sign-out');
    save.resolve();
    await flush();
    ok(h.state.signOutCalls === 1, 'M-1: delete proceeds once the save has settled');
    assert.deepStrictEqual(h.state.order, ['setLocation:DE', 'signOut']);
    ok(true, 'M-1: setLocation strictly ordered before the delete');
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push(signedOutStatus);
    gate.resolve(1);
    await signingOut;
    await flush();
  }

  // ===== L-2: stale Test delay keeps freshTest =====
  {
    const h = await freshList();
    const staleTest = h.testBtn.onclick;
    const fetch = deferred();
    h.state.locationsQueue.push(() => fetch.promise);
    const repaint = h.paintMozillaLocations(); // plain repaint, fetch in flight
    staleTest(); // old DOM still visible
    fetch.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await repaint;
    await flush();
    ok(h.state.pingCalls.length === 1 && h.state.pingCalls[0].opts.fresh === true,
      'L-2: stale Test tap still measures fresh (figures were fresh: plain repaint would not)');
    assert.deepStrictEqual(h.state.pingCalls[0].codes, ['DE', 'NL']);
    ok(true, 'L-2: stale Test measures all locations');
  }

  // ===== L-2: stale per-row Ping keeps its code =====
  {
    const h = await freshList();
    const staleChip = h.chip.onclick;
    const fetch = deferred();
    h.state.locationsQueue.push(() => fetch.promise);
    const repaint = h.paintMozillaLocations();
    staleChip({ stopPropagation() {} });
    fetch.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await repaint;
    await flush();
    ok(h.state.pingCalls.length === 1 && h.state.pingCalls[0].codes.join(',') === 'DE' &&
       h.state.pingCalls[0].opts.fresh === true,
      'L-2: stale per-row Ping measures only its row, fresh');
  }

  // ===== L-2: stale row tap keeps its choice =====
  {
    const h = await freshList();
    const staleRow = h.deRow.onclick;
    const fetch = deferred();
    h.state.locationsQueue.push(() => fetch.promise);
    const repaint = h.paintMozillaLocations();
    staleRow();
    fetch.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await repaint;
    await flush();
    assert.deepStrictEqual(h.state.setLocationCalls, ['DE']);
    ok(true, 'L-2: stale row tap still chooses that location after the repaint');
    ok(h.panel.innerHTML.includes('Germany ●'), 'L-2: chosen marker lands on the preserved choice');
  }

  // ===== L-2: stale choice for a vanished row is dropped =====
  {
    const h = await freshList();
    const staleRow = h.deRow.onclick;
    const fetch = deferred();
    h.state.locationsQueue.push(() => fetch.promise);
    const repaint = h.paintMozillaLocations();
    staleRow();
    fetch.resolve(listOf([loc('NL', 'Netherlands', 60), loc('US', 'United States', 90)], freshNow()));
    await repaint;
    await flush();
    ok(h.state.setLocationCalls.length === 0,
      'L-2: stale choice dropped when the row no longer exists (never chooses blind)');
  }

  // ===== L-2: preserved choice queues behind a busy save =====
  {
    const h = await freshList();
    const save = deferred();
    let first = true;
    h.state.setLocationImpl = () => {
      if (first) { first = false; return save.promise; }
      return Promise.resolve();
    };
    h.deRow.onclick(); // DE save in flight
    await flush();
    const staleNl = h.nlRow.onclick;
    const fetch = deferred();
    h.state.locationsQueue.push(() => fetch.promise);
    const repaint = h.paintMozillaLocations();
    staleNl(); // preserved NL choice while DE save busy
    fetch.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await repaint;
    await flush();
    assert.deepStrictEqual(h.state.setLocationCalls, ['DE']);
    save.resolve();
    await flush();
    assert.deepStrictEqual(h.state.setLocationCalls, ['DE', 'NL']);
    ok(true, 'L-2: preserved choice applies after the busy save settles');
    ok(h.panel.innerHTML.includes('Netherlands ●'), 'L-2: queued choice marker lands');
  }

  // ===== L-2: stale Stop must not resurrect an auto-ping =====
  {
    const h = await pingInFlight(); // auto-ping running, figures stale
    const staleStop = h.testBtn.onclick;
    const fetch = deferred();
    h.state.locationsQueue.push(() => fetch.promise);
    const repaint = h.paintMozillaLocations(); // plain repaint would auto-ping (stale)
    staleStop();
    fetch.resolve(listOf([loc('DE', 'Germany'), loc('NL', 'Netherlands')])); // still stale
    await repaint;
    await flush();
    ok(h.state.pingCalls.length === 1, 'L-2: stale Stop starts no new measurement');
    ok(h.panel.innerHTML.includes('Stopped — no new measurement was started.'),
      'L-2: stale Stop is honoured in words on the repainted panel');
    ok(h.panel.innerHTML.includes('Test delay') && !h.panel.innerHTML.includes('>Stop<'),
      'L-2: panel shows Test delay after the honoured stop');
  }

  // ===== L-2: stale Stop then stale Test — latest intent wins =====
  {
    const h = await pingInFlight();
    const staleStop = h.testBtn.onclick;
    const fetch = deferred();
    h.state.locationsQueue.push(() => fetch.promise);
    const repaint = h.paintMozillaLocations();
    staleStop();
    staleStop(); // button still reads Stop on the old DOM; second tap is still stop
    fetch.resolve(listOf([loc('DE', 'Germany'), loc('NL', 'Netherlands')]));
    await repaint;
    await flush();
    ok(h.state.pingCalls.length === 1, 'L-2: repeated stale Stop still starts nothing');
    h.testBtn.onclick(); // new DOM Test delay is live
    await flush();
    ok(h.state.pingCalls.length === 2 && h.state.pingCalls[1].opts.fresh === true,
      'L-2: Test delay after the honoured stop measures fresh normally');
  }

  // ===== L-2: stale Test intent survives a transient empty list (one retry) =====
  {
    const h = await freshList();
    const staleTest = h.testBtn.onclick;
    const fetch = deferred();
    h.state.locationsQueue.push(() => fetch.promise);
    const repaint = h.paintMozillaLocations();
    staleTest();
    h.state.guardianQueue.push(h.account); // empty-branch status read
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    fetch.resolve({ locations: [], fetch_error: 'blip', pinged_at: null });
    await repaint;
    await flush();
    ok(h.state.pingCalls.length === 1 && h.state.pingCalls[0].opts.fresh === true,
      'L-2: stale Test intent retries once past a transient empty list and measures fresh');
  }

  // ===== L-3: choose finally must not supersede a newer fresh ping =====
  {
    const h = await freshList();
    const save = deferred();
    h.state.setLocationImpl = () => save.promise;
    h.deRow.onclick(); // choose DE, save in flight
    await flush();
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await h.paintMozillaLocations({ freshTest: true }); // repaint starts manual fresh ping
    await flush();
    assert.strictEqual(h.state.pingCalls.length, 1, 'fresh ping running');
    const run = h.state.pingCalls[0];
    const locCalls = h.state.locationsCalls;
    save.resolve(); // choose finally runs now
    await flush();
    ok(run.opts.signal.aborted === false, 'L-3: choose finally does not abort the newer fresh ping');
    ok(h.state.locationsCalls === locCalls && h.state.pingCalls.length === 1,
      'L-3: choose finally starts no repaint and no downgraded auto run');
    ok(h.panel.innerHTML.includes('Germany ●') && h.panel.innerHTML.includes('>Stop<'),
      'L-3: marker refreshed in place while the fresh ping keeps running');
    run.onRec({ code: 'DE', ping_ms: 41 });
    run.onRec({ code: 'NL', ping_ms: 61 });
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany', 41), loc('NL', 'Netherlands', 61)], freshNow()));
    run.resolve();
    await flush();
    ok(h.panel.innerHTML.includes('2 of 2 locations answered.') && h.panel.innerHTML.includes('Germany ●'),
      'L-3: fresh ping completes with its summary and the marker intact');
  }

  // ===== L-3: save landing during a fetch is not overwritten by its stale settings read =====
  {
    const h = await freshList();
    const save = deferred();
    h.state.setLocationImpl = () => save.promise;
    h.deRow.onclick();
    await flush();
    const fetch = deferred();
    h.state.locationsQueue.push(() => fetch.promise);
    h.state.settingsQueue.push(''); // repaint reads chosen before the save lands
    const repaint = h.paintMozillaLocations();
    save.resolve(); // save lands while the repaint is fetching
    await flush();
    fetch.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await repaint;
    await flush();
    ok(h.panel.innerHTML.includes('Germany ●'),
      'L-3: stale settings read does not overwrite the landed save');
    ok(h.state.pingCalls.length === 0, 'L-3: no ping was started or downgraded in the process');
  }

  // ===== L-4: duplicate fresh-list codes cannot overcount =====
  {
    const h = await freshList();
    h.chip.onclick({ stopPropagation() {} }); // per-row Ping DE
    await flush();
    const run = h.state.pingCalls[0];
    run.onRec({ code: 'DE', ping_ms: 41 });
    h.state.locationsQueue.push(listOf(
      [loc('DE', 'Germany', 41), loc('DE', 'Germany', 41), loc('DE', 'Germany', 41),
       loc('NL', 'Netherlands', 60)], freshNow()));
    run.resolve();
    await flush();
    ok(h.panel.innerHTML.includes('1 of 1 locations answered.') &&
       !h.panel.innerHTML.includes('3 of 1'),
      'L-4: duplicate DE rows in the fresh list report 1 of 1, never 3 of 1');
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
  { // A-M2/M-1 sign-out guard removed -> record paints mid-sign-out
    const mut = mutate(region,
      'mozillaSigningOut = true;\n    mozillaLocationsPaintGen++;\n    mozillaPendingIntent = null;\n    supersedeMozillaPing();',
      '', 'sign-out guard');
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
      'if (!isRec(l) && tested.has(code) &&',
      'if (!isRec(l) &&', 'summary scope');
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

  { // M-1 guard+epoch removed -> choose races the delete
    const mut = mutate(region,
      'mozillaSigningOut = true;\n    mozillaLocationsPaintGen++;',
      '', 'M-1 sign-out guard+epoch');
    const h = await freshList(mut);
    const gate = deferred();
    h.state.signOutImpl = () => gate.promise;
    const signingOut = h.mozillaSignOut();
    await flush();
    h.deRow.onclick();
    await flush();
    ok(h.state.setLocationCalls.length === 1,
      'NEGATIVE CONTROL M-1: without guard+epoch, choose issues setLocation during the delete (lock detects it)');
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push(signedOutStatus);
    gate.resolve(1);
    await signingOut;
    await flush();
  }
  { // M-1 single-flight removed -> double delete
    const mut = mutate(region, 'if (mozillaSignOutFlight) return mozillaSignOutFlight;',
      '', 'M-1 single-flight');
    const h = await freshList(mut);
    const gates = [];
    h.state.signOutImpl = () => { const g = deferred(); gates.push(g); return g.promise; };
    const first = h.mozillaSignOut();
    await flush();
    const second = h.mozillaSignOut();
    await flush();
    ok(h.state.signOutCalls === 2,
      'NEGATIVE CONTROL M-1: without single-flight, double tap double-fires the delete (lock detects it)');
    h.state.locationsQueue.push(listOf([]), listOf([]));
    h.state.guardianQueue.push(signedOutStatus, signedOutStatus);
    gates.forEach(g => g.resolve(1));
    await Promise.allSettled([first, second]);
    await flush();
  }
  { // L-2 fresh intent removed -> stale Test loses the measurement
    const mut = mutate(region, 'intent.freshTest = true; intent.pingCodes = null;',
      'intent.freshTest = false; intent.pingCodes = null;', 'L-2 fresh intent');
    const h = await freshList(mut);
    const staleTest = h.testBtn.onclick;
    const fetch = deferred();
    h.state.locationsQueue.push(() => fetch.promise);
    const repaint = h.paintMozillaLocations();
    staleTest();
    fetch.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await repaint;
    await flush();
    ok(h.state.pingCalls.length === 0,
      'NEGATIVE CONTROL L-2: without fresh intent, stale Test measures nothing (lock detects it)');
  }
  { // L-2 stop intent removed -> stale Stop resurrects auto-ping
    const mut = mutate(region, 'intent.stop = true;', 'intent.stop = false;', 'L-2 stop intent');
    const h = await pingInFlight(mut);
    const staleStop = h.testBtn.onclick;
    const fetch = deferred();
    h.state.locationsQueue.push(() => fetch.promise);
    const repaint = h.paintMozillaLocations();
    staleStop();
    fetch.resolve(listOf([loc('DE', 'Germany'), loc('NL', 'Netherlands')]));
    await repaint;
    await flush();
    ok(h.state.pingCalls.length === 2,
      'NEGATIVE CONTROL L-2: without stop intent, stale Stop resurrects an auto-ping (lock detects it)');
  }
  { // L-3 finally repaint restored -> fresh ping superseded/downgraded
    const mut = mutate(region, 'else if (mozillaLatestPaintRows) mozillaLatestPaintRows();',
      'else paintMozillaLocations().catch(() => {});', 'L-3 finally repaint');
    const h = await freshList(mut);
    const save = deferred();
    h.state.setLocationImpl = () => save.promise;
    h.deRow.onclick();
    await flush();
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await h.paintMozillaLocations({ freshTest: true });
    await flush();
    const run = h.state.pingCalls[0];
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    save.resolve();
    await flush();
    ok(run.opts.signal.aborted === true,
      'NEGATIVE CONTROL L-3: with finally repaint, the newer fresh ping is superseded (lock detects it)');
  }
  { // L-4 row counting restored -> 3 of 1
    const mut = mutate(region, 'const answeredCodes = new Set();',
      'const answeredCodes = { _n: 0, add() { this._n++; }, get size() { return this._n; } };',
      'L-4 dedupe');
    const h = await freshList(mut);
    h.chip.onclick({ stopPropagation() {} });
    await flush();
    const run = h.state.pingCalls[0];
    run.onRec({ code: 'DE', ping_ms: 41 });
    h.state.locationsQueue.push(listOf(
      [loc('DE', 'Germany', 41), loc('DE', 'Germany', 41), loc('DE', 'Germany', 41)], freshNow()));
    run.resolve();
    await flush();
    ok(h.panel.innerHTML.includes('3 of 1 locations answered.'),
      'NEGATIVE CONTROL L-4: counting rows reports 3 of 1 (lock detects it)');
  }

  console.log('\nALL', n, 'CHECKS PASS');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
