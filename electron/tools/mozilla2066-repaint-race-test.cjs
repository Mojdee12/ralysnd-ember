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
 *
 * BUILD 2066 GA extends it with round-2 M-1R (sign-out window
 * covers Connect/hero/auto-reconnect; sign-out refuses while
 * sign-in/prepare/connect is in flight — first-started-wins)
 * and L-2R (pending intent carried across a superseding
 * repaint, consumed once at the decision).
 *
 * BUILD 2067 extends it with strict-2066 A2-L1 (account-card
 * paint generation epoch: a held pre-sign-out poll paint must
 * not paint Signed in / set mozillaAccountState after sign-out;
 * overlapping account paints resolve last-started-wins).
 *
 * BUILD 2067 GB extends it with adversarial round-2 ADV2-4
 * (the Mozilla template card render() rebuilds asserted
 * "Not signed in" pre-read while the async account paint was
 * held/superseded; template is now neutral — Unknown /
 * "Account state unknown", the Account sibling's shape — and
 * only a landed paint asserts signed-in/out).
 *
 * BUILD 2066 HA extends it with round-3 L-2R2 (intent epoch:
 * a direct live-panel choose/Test/Ping/Stop during the paint
 * decision read invalidates the older carried intent, and the
 * decision starts nothing on top of the direct action) and
 * M-1R2 (sign-out completion cancels the pending
 * auto-reconnect timer and clears wasLive).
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
ok(/mozillaSigningOut = true;\s*\n\s*mozillaLocationsPaintGen\+\+;[\s\S]{0,300}supersedeMozillaPing\(\);[\s\S]{0,700}CTRLS\.mozilla\.signOut\(\)/.test(region),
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

// --- BUILD 2066 GA source locks (M-1R / L-2R) ---
ok(/if \(engine === 'mozilla' && !wasConnected && mozillaSigningOut\) \{[\s\S]{0,300}sign-out is still in progress/.test(app),
  'M-1R: toggleConnect Mozilla connect refuses during sign-out (funnel guard, honest note)');
ok(/const signOutBlocksConnect = barEng === 'mozilla' && mozillaSigningOut && !connected;/.test(app) &&
   /btn\.classList\.toggle\('dis', signOutBlocksConnect\);/.test(app) &&
   /Sign-out in progress — Connect waits for it to finish/.test(app),
  'M-1R: hero Connect disabled (dis + aria + pointer-events + sub-line) during sign-out, Disconnect stays live');
ok((app.match(/if \(eng === 'mozilla' && mozillaSigningOut\) return;/g) || []).length === 2,
  'M-1R: auto-reconnect neither schedules nor fires during sign-out');
ok(/if \(mozillaSignInFlight\) \{[\s\S]{0,160}finish or cancel it, then sign out/.test(region) &&
   /if \(mozillaPrepareFlights\.size\) \{[\s\S]{0,160}Guardian pass prepare is still in progress/.test(region) &&
   /if \(mozillaConnectFlight \|\|/.test(region),
  'M-1R: sign-out refuses while sign-in / prepare / connect is in flight (first-started-wins)');
ok((app.match(/CTRLS\.mozilla\.prepareIfNeeded\(/g) || []).length === 1 &&
   /function mozillaPrepareTracked\(opts\)/.test(region) &&
   (app.match(/mozillaPrepareTracked\(/g) || []).length >= 4,
  'M-1R: every app.js prepare goes through the tracked wrapper (one direct call, inside it)');
ok(/mozillaPendingIntent = retryIntent[\s\S]{0,700}: mozillaPendingIntent\s*\n\s*\? \{ \.\.\.mozillaPendingIntent, gen: paintGen \}/.test(region),
  'L-2R: pending intent carried across a superseding repaint, re-keyed to the new gen');
ok(/stop: !!\(retryIntent\.stop \|\| \(mozillaPendingIntent && mozillaPendingIntent\.stop\)\)/.test(region),
  'L-2R: explicit retry intent merges with carried intent, stop wins');
ok(/mozillaPendingIntent = null;\s*\n\s*await paintMozillaAccount\(\);/.test(app),
  'L-2R bound: sign-in settle clears pre-sign-in intent (account context changed)');

// --- BUILD 2066 HA source locks (L-2R2 / M-1R2) ---
ok(/let mozillaIntentEpoch = 0;/.test(region) &&
   /epoch: mozillaIntentEpoch, freshTest: false/.test(region) &&
   /if \(intent\.epoch !== mozillaIntentEpoch\) return null;/.test(region),
  'L-2R2: intent stamped with the epoch at recording, dropped at take if a direct action moved it');
ok(/if \(direct\) mozillaIntentEpoch\+\+;/.test(region) &&
   (region.match(/mozillaIntentEpoch\+\+;/g) || []).length === 3 &&
   /runPing\(current\.map\(l => l\.code\)\.filter\(Boolean\), true, false, true\)/.test(region) &&
   /runPing\(\[chip\.dataset\.code\]\.filter\(Boolean\), true, false, true\)/.test(region),
  'L-2R2: direct Test/Ping (direct flag), Stop and choose each bump the intent epoch; stale/decision runs do not');
ok(/const epochAtDecision = mozillaIntentEpoch;[\s\S]{0,1600}const directActedDuringDecision = mozillaIntentEpoch !== epochAtDecision;/.test(region),
  'L-2R2: paint decision captures the epoch before its status read and detects a direct action during it');
ok(/mozillaIntentEpoch === epochAtDefer\) choose\(country\);/.test(region),
  'L-2R2: deferred carried choice rechecks the epoch after the earlier save settles');
ok(/function mozillaRetireAutoReconnect\(\) \{[\s\S]{0,700}clearTimeout\(autoReconnectState\.timer\);[\s\S]{0,400}delete autoReconnectWasLive\.mozilla;[\s\S]{0,120}userStoppedEngine\.mozilla = true;/.test(region),
  'M-1R2: retire cancels the pending timer, clears wasLive and marks user-stopped');
ok(/removed = await CTRLS\.mozilla\.signOut\(\);[\s\S]{0,400}mozillaRetireAutoReconnect\(\);\s*\n\s*\} catch \(e\) \{/.test(region),
  'M-1R2: retire runs on sign-out completion (delete resolved), never on the failure path');

// --- BUILD 2067 source locks (A2-L1 account paint epoch) ---
ok(/let mozillaAccountState = 'unknown';[^\n]*\n(?:\/\*[\s\S]*?\*\/\n)?let mozillaAccountPaintGen = 0;/.test(app),
  'A2-L1: account paint generation epoch declared beside mozillaAccountState');
ok(/async function paintMozillaAccount\(opts\) \{[\s\S]{0,700}if \(mozillaSigningOut && !\(opts && opts\.fromSignOut\)\) return;[\s\S]{0,300}const card = cardByHead\(document, \/account\/i\);\s*\n\s*if \(!card\) return;\s*\n\s*const paintGen = \+\+mozillaAccountPaintGen;/.test(app),
  'A2-L1: paint refuses during sign-out (no bump), missing card returns before bumping, proceeding paint bumps+captures');
ok((app.match(/if \(!paintCurrent\(\)\) return;/g) || []).length >= 4,
  'A2-L1: success + catch rechecks in both account painters');
ok(/mozillaSigningOut = true;\s*\n\s*mozillaLocationsPaintGen\+\+;\s*\n\s*mozillaAccountPaintGen\+\+;/.test(region),
  'A2-L1: sign-out bumps the account epoch at delete start, beside the locations epoch');
ok((app.match(/paintMozillaAccount\(\{ fromSignOut: true \}\)/g) || []).length === 1,
  'A2-L1: exactly one fromSignOut repaint (sign-out itself)');
ok(/await paintMozillaAccount\(\)\.catch\(\(\) => \{\}\);\s*\n\s*await paintMozillaLocations\(\)\.catch\(\(\) => \{\}\);\s*\n\s*throw e;/.test(region),
  'A2-L1: failed sign-out repaints account + locations before surfacing the error');
ok(/async function paintAccountMozilla\(\) \{[\s\S]{0,900}if \(mozillaSigningOut\) return;[\s\S]{0,700}if \(!pill \|\| !title\) return;\s*\n\s*const paintGen = \+\+mozillaAccountPaintGen;/.test(app),
  'A2-L1 sibling: Account-page painter shares the epoch + sign-out refusal, elements check before bump');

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
    paintErrors: [], notes: [], accountPaintCalls: [],
    prepareImpl: async () => ({ verdict: 'proceed' }), prepareCalls: 0,
    refreshBarCalls: 0,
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
    prepareIfNeeded: async opts => {
      state.prepareCalls++;
      state.order.push('prepare');
      return state.prepareImpl(opts);
    },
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
    paintMozillaAccount: async opts => { state.accountPaintCalls.push(opts || null); },
    /* BUILD 2067 (A2-L1): account epoch lives beside
     * mozillaAccountState in app.js, outside the extracted
     * region; the sandbox global stands in so sign-out's
     * start bump is observable. */
    mozillaAccountPaintGen: 0,
    engineState: new Map(),
    isConnectedWord: w => String(w || '').trim().toLowerCase() === 'connected',
    isInFlightWord: w => ['connecting', 'starting', 'registering', 'stopping']
      .includes(String(w || '').trim().toLowerCase()),
    openExternalUrl: async () => true,
    /* BUILD 2066 GA: sign-in flight lives outside the extracted
     * region in app.js; the sandbox global stands in for it. */
    mozillaSignInFlight: null,
    refreshConnectBar: () => { state.refreshBarCalls++; },
    /* BUILD 2066 HA (M-1R2): reconnect policy state lives
     * outside the extracted region in app.js; sandbox globals
     * stand in, shared by reference so tests can arm/inspect
     * the pending timer the sign-out completion must retire. */
    autoReconnectState: { timer: null, attempts: 0, engine: null },
    autoReconnectWasLive: {},
    userStoppedEngine: {},
  };
  vm.createContext(sandbox);
  const api = vm.runInContext(src +
    '\n;({ paintMozillaLocations, mozillaSignOut, mozillaPrepareTracked });', sandbox);
  return { ...api, panel, testBtn, chip, recRow, fastestRow, deRow, nlRow, state, account, sandbox };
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

  // ===== BUILD 2066 GA: L-2R intent carried across a second repaint =====
  /* Stale tap during repaint A's fetch, then plain repaint B
   * supersedes A before A lands. FB dropped the intent at B's
   * paint start; GA carries it to B's decision, consumed once. */
  {
    const h = await freshList();
    const staleRow = h.deRow.onclick;
    const fetchA = deferred();
    h.state.locationsQueue.push(() => fetchA.promise);
    const repaintA = h.paintMozillaLocations();
    staleRow(); // preserved DE choice, keyed to A
    const fetchB = deferred();
    h.state.locationsQueue.push(() => fetchB.promise);
    const repaintB = h.paintMozillaLocations(); // B supersedes A
    fetchB.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await repaintB;
    await flush();
    assert.deepStrictEqual(h.state.setLocationCalls, ['DE']);
    ok(true, 'L-2R: stale choice survives a second superseding repaint and applies once');
    fetchA.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await repaintA;
    await flush();
    assert.deepStrictEqual(h.state.setLocationCalls, ['DE']);
    ok(true, 'L-2R: superseded repaint A landing late does not re-apply the choice');
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await h.paintMozillaLocations(); // plain repaint C
    await flush();
    assert.deepStrictEqual(h.state.setLocationCalls, ['DE']);
    ok(true, 'L-2R: consumed intent does not resurrect on a later repaint');
  }
  {
    const h = await freshList();
    const staleTest = h.testBtn.onclick;
    const fetchA = deferred();
    h.state.locationsQueue.push(() => fetchA.promise);
    const repaintA = h.paintMozillaLocations();
    staleTest();
    const fetchB = deferred();
    h.state.locationsQueue.push(() => fetchB.promise);
    const repaintB = h.paintMozillaLocations();
    fetchB.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await repaintB;
    await flush();
    ok(h.state.pingCalls.length === 1 && h.state.pingCalls[0].opts.fresh === true,
      'L-2R: stale Test survives a second repaint and measures fresh (figures were fresh)');
    fetchA.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await repaintA;
    await flush();
    ok(h.state.pingCalls.length === 1, 'L-2R: late A starts no second measurement');
  }
  {
    const h = await pingInFlight(); // auto-ping running, figures stale
    const staleStop = h.testBtn.onclick;
    const fetchA = deferred();
    h.state.locationsQueue.push(() => fetchA.promise);
    const repaintA = h.paintMozillaLocations();
    staleStop();
    const fetchB = deferred();
    h.state.locationsQueue.push(() => fetchB.promise);
    const repaintB = h.paintMozillaLocations(); // plain B would auto-ping (stale)
    fetchB.resolve(listOf([loc('DE', 'Germany'), loc('NL', 'Netherlands')])); // still stale
    await repaintB;
    await flush();
    ok(h.state.pingCalls.length === 1,
      'L-2R: stale Stop carried across B never resurrects an auto-ping');
    ok(h.panel.innerHTML.includes('Stopped — no new measurement was started.'),
      'L-2R: carried stop honoured in words at B decision');
    fetchA.resolve(listOf([loc('DE', 'Germany'), loc('NL', 'Netherlands')]));
    await repaintA;
    await flush();
    ok(h.state.pingCalls.length === 1, 'L-2R: late A does not resurrect past the carried stop');
  }
  {
    /* Carried stop vs header freshTest on B: stop is the newer
     * user intent than the measurement B was started for. */
    const h = await pingInFlight();
    const staleStop = h.testBtn.onclick;
    const fetchA = deferred();
    h.state.locationsQueue.push(() => fetchA.promise);
    const repaintA = h.paintMozillaLocations();
    staleStop();
    const fetchB = deferred();
    h.state.locationsQueue.push(() => fetchB.promise);
    const repaintB = h.paintMozillaLocations({ freshTest: true });
    fetchB.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await repaintB;
    await flush();
    ok(h.state.pingCalls.length === 1, 'L-2R: carried stop wins over B header freshTest');
    fetchA.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await repaintA;
    await flush();
  }
  {
    /* Carried intent + B transient-empty: exactly one retry. */
    const h = await freshList();
    const staleTest = h.testBtn.onclick;
    const fetchA = deferred();
    h.state.locationsQueue.push(() => fetchA.promise);
    const repaintA = h.paintMozillaLocations();
    staleTest();
    const fetchB = deferred();
    h.state.locationsQueue.push(() => fetchB.promise);
    const repaintB = h.paintMozillaLocations();
    h.state.guardianQueue.push(h.account); // B empty-branch status
    h.state.locationsQueue.push(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    fetchB.resolve({ locations: [], fetch_error: 'blip', pinged_at: null });
    await repaintB;
    await flush();
    ok(h.state.pingCalls.length === 1 && h.state.pingCalls[0].opts.fresh === true,
      'L-2R: carried Test retries once past B transient empty and measures fresh');
    fetchA.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await repaintA;
    await flush();
    ok(h.state.pingCalls.length === 1, 'L-2R: retry consumed once, late A adds nothing');
  }

  // ===== BUILD 2066 GA: M-1R sign-out refuses in-flight flows =====
  {
    const h = await freshList();
    h.sandbox.mozillaSignInFlight = new Promise(() => {}); // sign-in waiting on browser
    await assert.rejects(h.mozillaSignOut(), /sign-in is still in progress/);
    ok(h.state.signOutCalls === 0, 'M-1R: sign-out refuses during sign-in, delete never issued');
    ok(!h.panel.classList.contains('dis'), 'M-1R: refused sign-out disables nothing');
    h.sandbox.mozillaSignInFlight = null;
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push(signedOutStatus);
    await h.mozillaSignOut();
    await flush();
    ok(h.state.signOutCalls === 1, 'M-1R: sign-out proceeds once sign-in has settled');
  }
  {
    const h = await freshList();
    const prep = deferred();
    h.state.prepareImpl = () => prep.promise;
    const preparing = h.mozillaPrepareTracked({ force: true });
    await flush();
    ok(h.state.prepareCalls === 1, 'M-1R setup: prepare in flight');
    await assert.rejects(h.mozillaSignOut(), /Guardian pass prepare is still in progress/);
    ok(h.state.signOutCalls === 0, 'M-1R: sign-out refuses during prepare, delete never issued');
    prep.resolve({ verdict: 'proceed' });
    await preparing;
    await flush();
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push(signedOutStatus);
    await h.mozillaSignOut();
    await flush();
    ok(h.state.signOutCalls === 1, 'M-1R: sign-out proceeds once prepare has settled');
  }
  {
    const h = await freshList();
    h.sandbox.engineState.set('mozilla', 'Connecting');
    await assert.rejects(h.mozillaSignOut(), /still connecting/);
    ok(h.state.signOutCalls === 0, 'M-1R: sign-out refuses while Mozilla is connecting');
    h.sandbox.engineState.set('mozilla', 'Idle');
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push(signedOutStatus);
    await h.mozillaSignOut();
    await flush();
    ok(h.state.signOutCalls === 1, 'M-1R: sign-out proceeds from Idle');
  }
  {
    /* Prepare starting during sign-out refuses; hero repaints. */
    const h = await freshList();
    const gate = deferred();
    h.state.signOutImpl = () => gate.promise;
    const barBefore = h.state.refreshBarCalls;
    const signingOut = h.mozillaSignOut();
    await flush();
    ok(h.state.refreshBarCalls > barBefore,
      'M-1R: sign-out start repaints the hero Connect (disabled face)');
    assert.throws(() => h.mozillaPrepareTracked(), /Sign-out is still in progress/);
    ok(h.state.prepareCalls === 0, 'M-1R: prepare cannot start during sign-out');
    const barDuring = h.state.refreshBarCalls;
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push(signedOutStatus);
    gate.resolve(1);
    await signingOut;
    await flush();
    ok(h.state.refreshBarCalls > barDuring,
      'M-1R: sign-out settle repaints the hero Connect (enabled face)');
  }

  // ===== BUILD 2066 GA: M-1R toggleConnect / hero / auto-reconnect =====
  const extractFn = (startMark, endMark) => {
    const s = app.indexOf(startMark);
    const e = app.indexOf(endMark, s);
    assert.ok(s > 0 && e > s, 'extract located: ' + startMark);
    return app.slice(s, e);
  };
  function toggleHarness(src) {
    const st = { prepareCalls: 0, toggleCalls: 0, notes: [], flightDuringToggle: undefined,
      prepareImpl: async () => ({ verdict: 'proceed' }), toggleImpl: async () => {} };
    const sandbox = {
      console, setTimeout, clearTimeout,
      CTRLS: { mozilla: {
        running: false,
        toggle: async () => {
          st.toggleCalls++;
          st.flightDuringToggle = sandbox.mozillaConnectFlight;
          return st.toggleImpl();
        },
      } },
      engineState: new Map([['mozilla', 'Idle']]),
      selectedProfileFor: () => null, selectedProfile: () => null,
      connectedProfileFor: () => null, v2rayAttemptProfile: null, // ADV11-1
      clearV2rayAttemptProfile: () => {},
      shellLog: () => {},
      isConnectedWord: w => String(w || '').trim().toLowerCase() === 'connected',
      isInFlightWord: w => ['connecting', 'starting', 'registering', 'stopping']
        .includes(String(w || '').trim().toLowerCase()),
      settingGet: () => undefined,
      showSvcNote: m => st.notes.push(m),
      showSvcError: () => {},
      ENGINE_LABEL: { mozilla: 'Mozilla' },
      autoReconnectState: { timer: null, attempts: 0, engine: null },
      userStoppedEngine: {},
      mozillaSigningOut: false,
      mozillaConnectFlight: null,
      mozillaPrepareTracked: async () => { st.prepareCalls++; return st.prepareImpl(); },
      refreshRailStates: () => {}, refreshConnectBar: () => {},
      perAppOpts: () => ({}),
      killSwitchUserDisconnected: async () => {},
      cancelInFlightConnect: async () => {},
    };
    vm.createContext(sandbox);
    const toggleConnect = vm.runInContext(src + '\n;toggleConnect;', sandbox);
    return { toggleConnect, st, sandbox };
  }
  /* BUILD 2067 ADV2-1: toggleConnect claims a funnel
   * attempt token — prepend the real helpers. */
  const toggleSrc = extractFn('function wordOfFace', '\n') +
    extractFn('let toggleAttemptSeq', '/* BUILD 2049 (Item 4, D-2)') +
    extractFn('async function toggleConnect(engine)', '/* ---------- note/error bar');
  {
    const h = toggleHarness(toggleSrc);
    h.sandbox.mozillaSigningOut = true;
    await h.toggleConnect('mozilla');
    ok(h.st.prepareCalls === 0 && h.st.toggleCalls === 0,
      'M-1R: hero Connect during sign-out issues no prepare and no toggle');
    ok(h.st.notes.some(m => /sign-out is still in progress/.test(m)),
      'M-1R: refused Connect says why, honestly');
    ok(h.sandbox.engineState.get('mozilla') === 'Idle',
      'M-1R: refused Connect paints no Connecting/Failed word');
  }
  {
    const h = toggleHarness(toggleSrc);
    await h.toggleConnect('mozilla');
    ok(h.st.prepareCalls === 1 && h.st.toggleCalls === 1,
      'M-1R: normal Connect still prepares then toggles');
    ok(!!h.st.flightDuringToggle, 'M-1R: connect flight registered for the whole toggle');
    ok(h.sandbox.mozillaConnectFlight === null, 'M-1R: connect flight cleared on settle');
  }
  {
    const h = toggleHarness(toggleSrc);
    h.sandbox.engineState.set('mozilla', 'Connected');
    h.sandbox.mozillaSigningOut = true;
    await h.toggleConnect('mozilla');
    ok(h.st.toggleCalls === 1 && h.st.prepareCalls === 0,
      'M-1R: deliberate Disconnect during sign-out stays allowed');
  }
  {
    const h = toggleHarness(toggleSrc);
    h.st.prepareImpl = async () => {
      h.sandbox.mozillaSigningOut = true; // flag flips mid-prepare
      return { verdict: 'proceed' };
    };
    await h.toggleConnect('mozilla');
    ok(h.st.toggleCalls === 0,
      'M-1R: core never told to connect if sign-out began during prepare');
    ok(h.sandbox.engineState.get('mozilla') === 'Idle',
      'M-1R: mid-prepare sign-out resolves the word to Idle');
  }
  function routeBarHarness(src) {
    const mk = () => {
      const classes = new Set(); const attrs = {};
      return { style: {}, textContent: '', className: '', innerHTML: '',
        classList: { toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); },
          contains: c => classes.has(c) },
        setAttribute: (k, v) => { attrs[k] = v; },
        removeAttribute: k => { delete attrs[k]; },
        getAttribute: k => (k in attrs ? attrs[k] : null) };
    };
    const els = { 'route-connect': mk(), 'route-connect-word': mk(), 'route-connect-sub': mk() };
    const sandbox = {
      console,
      document: { getElementById: id => els[id] || null },
      engineState: new Map([['mozilla', 'Idle']]),
      isConnectedWord: w => String(w || '').trim().toLowerCase() === 'connected',
      isInFlightWord: () => false,
      selectedProfileFor: () => null, connectedProfileFor: () => null, // ADV11-1
      ENGINE_LABEL: { mozilla: 'Mozilla' },
      mozillaSigningOut: false,
      mozillaBootstrapAttempt: () => false, // SB re-pin (ADV14-3 prepare paint)
    };
    vm.createContext(sandbox);
    const paintRouteBar = vm.runInContext(src + '\n;paintRouteBar;', sandbox);
    return { paintRouteBar, els, sandbox };
  }
  const routeBarSrc = extractFn('function paintRouteBar(barEng)', 'function refreshConnectBar()');
  {
    const h = routeBarHarness(routeBarSrc);
    h.sandbox.mozillaSigningOut = true;
    h.paintRouteBar('mozilla');
    const btn = h.els['route-connect'];
    ok(btn.classList.contains('dis') && btn.getAttribute('aria-disabled') === 'true' &&
       btn.style.pointerEvents === 'none',
      'M-1R: hero Connect visibly disabled during sign-out');
    ok(/Sign-out in progress/.test(h.els['route-connect-sub'].textContent),
      'M-1R: hero sub-line says why Connect waits');
    h.sandbox.engineState.set('mozilla', 'Connected');
    h.paintRouteBar('mozilla');
    ok(!btn.classList.contains('dis') && btn.style.pointerEvents === '',
      'M-1R: Disconnect stays enabled during sign-out');
    h.sandbox.engineState.set('mozilla', 'Idle');
    h.sandbox.mozillaSigningOut = false;
    h.paintRouteBar('mozilla');
    ok(!btn.classList.contains('dis') && btn.getAttribute('aria-disabled') === null,
      'M-1R: hero Connect re-enabled after sign-out');
  }
  function reconnectHarness(src) {
    const st = { toggleCalls: 0, notes: [], timerFn: null };
    const sandbox = {
      console,
      setTimeout: fn => { st.timerFn = fn; return 1; },
      clearTimeout: () => { st.timerFn = null; },
      settingGet: k => (k === 'autoReconnect' ? true : k === 'reconnectAttempts' ? 3 : 1),
      engineState: new Map([['mozilla', 'Failed']]),
      isConnectedWord: w => String(w || '').trim().toLowerCase() === 'connected',
      showSvcNote: m => st.notes.push(m),
      ENGINE_LABEL: { mozilla: 'Mozilla' },
      toggleConnect: async () => { st.toggleCalls++; },
      mozillaSigningOut: false,
    };
    vm.createContext(sandbox);
    const api = vm.runInContext(src +
      '\n;({ autoReconnectOnWord, autoReconnectState, autoReconnectWasLive, userStoppedEngine });', sandbox);
    api.autoReconnectWasLive.mozilla = true;
    return { ...api, st, sandbox };
  }
  const reconnectSrc = extractFn('let autoReconnectState', '/* BUILD 2062 (H-6)');
  {
    const h = reconnectHarness(reconnectSrc);
    h.sandbox.mozillaSigningOut = true;
    h.autoReconnectOnWord('mozilla', 'Failed');
    ok(h.st.timerFn === null && !h.st.notes.some(m => /reconnecting/.test(m)),
      'M-1R: auto-reconnect does not schedule during sign-out');
  }
  {
    const h = reconnectHarness(reconnectSrc);
    h.autoReconnectOnWord('mozilla', 'Failed');
    ok(typeof h.st.timerFn === 'function', 'M-1R setup: reconnect scheduled');
    h.sandbox.mozillaSigningOut = true; // sign-out begins before it fires
    h.st.timerFn();
    await flush();
    ok(h.st.toggleCalls === 0, 'M-1R: scheduled reconnect cannot fire during the delete');
    ok(h.autoReconnectState.attempts === 0, 'M-1R: dropped reconnect consumes no attempt');
  }
  {
    const h = reconnectHarness(reconnectSrc);
    h.autoReconnectOnWord('mozilla', 'Failed');
    h.st.timerFn();
    await flush();
    ok(h.st.toggleCalls === 1, 'M-1R: normal auto-reconnect still fires');
  }

  // ===== BUILD 2066 HA: L-2R2 direct action beats carried intent =====
  /* Rows painted, decision status read still in flight: the
   * window round 3 probe-proved. Setup per scenario: stale tap
   * during repaint A's fetch records the carried intent, repaint
   * B paints rows, B's guardianStatus decision read is deferred,
   * a direct action lands on B's live panel, then the decision
   * read resolves. */
  async function decisionWindow(src, staleTap) {
    const h = await freshList(src);
    const fetchA = deferred();
    h.state.locationsQueue.push(() => fetchA.promise);
    const repaintA = h.paintMozillaLocations();
    staleTap(h); // carried intent, keyed to A, carried into B
    const fetchB = deferred();
    const decision = deferred();
    h.state.locationsQueue.push(() => fetchB.promise);
    h.state.guardianQueue.push(() => decision.promise);
    const repaintB = h.paintMozillaLocations();
    return { h, fetchA, repaintA, fetchB, decision, repaintB };
  }
  const settleWindow = async w => {
    w.decision.resolve(w.h.account);
    await w.repaintB;
    await flush();
    w.fetchA.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await w.repaintA;
    await flush();
  };
  { // carried choose DE vs direct choose NL -> NL only
    const w = await decisionWindow(region, h => h.deRow.onclick());
    w.fetchB.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await flush(); // B rows live, decision read pending
    w.h.nlRow.onclick(); // direct NL
    await flush();
    assert.deepStrictEqual(w.h.state.setLocationCalls, ['NL']);
    await settleWindow(w);
    assert.deepStrictEqual(w.h.state.setLocationCalls, ['NL']);
    ok(true, 'L-2R2: direct NL choice is not overwritten by carried DE at the decision');
  }
  { // carried choose DE, no direct action -> still applies (epoch unchanged)
    const w = await decisionWindow(region, h => h.deRow.onclick());
    w.fetchB.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await flush();
    await settleWindow(w);
    assert.deepStrictEqual(w.h.state.setLocationCalls, ['DE']);
    ok(true, 'L-2R2: carried choice still applies when no direct action intervenes');
  }
  { // carried freshTest vs direct Test then direct Stop -> no resurrection
    const w = await decisionWindow(region, h => h.testBtn.onclick());
    w.h.state.guardianQueue.push(w.h.account); // direct run's ping gate
    w.fetchB.resolve(listOf([loc('DE', 'Germany'), loc('NL', 'Netherlands')])); // stale figures
    await flush();
    w.h.testBtn.onclick(); // direct Test
    await flush();
    ok(w.h.state.pingCalls.length === 1, 'L-2R2 setup: direct Test started one run');
    w.h.testBtn.onclick(); // direct Stop (button rewired as Stop)
    await flush();
    ok(w.h.state.pingCalls[0].opts.signal.aborted === true, 'L-2R2 setup: direct Stop aborted the run');
    await settleWindow(w);
    ok(w.h.state.pingCalls.length === 1,
      'L-2R2: carried freshTest + stale auto fallthrough do not resurrect past direct Stop');
  }
  { // carried stop vs direct Test -> run lives, no Stopped summary over it
    const h = await pingInFlight(); // auto run 1, figures stale
    const staleStop = h.testBtn.onclick;
    const fetchA = deferred();
    h.state.locationsQueue.push(() => fetchA.promise);
    const repaintA = h.paintMozillaLocations();
    staleStop(); // carried stop
    const fetchB = deferred();
    const decision = deferred();
    h.state.locationsQueue.push(() => fetchB.promise);
    h.state.guardianQueue.push(() => decision.promise, h.account); // decision, then gate
    const repaintB = h.paintMozillaLocations();
    fetchB.resolve(listOf([loc('DE', 'Germany'), loc('NL', 'Netherlands')]));
    await flush();
    h.testBtn.onclick(); // direct Test on B's live panel
    await flush();
    ok(h.state.pingCalls.length === 2, 'L-2R2 setup: direct Test started a run in the decision window');
    decision.resolve(h.account);
    await repaintB;
    await flush();
    ok(h.state.pingCalls.length === 2 && h.state.pingCalls[1].opts.signal.aborted === false &&
       !h.panel.innerHTML.includes('Stopped — no new measurement was started.'),
      'L-2R2: carried stop does not paint Stopped over / kill the newer direct Test');
    fetchA.resolve(listOf([loc('DE', 'Germany'), loc('NL', 'Netherlands')]));
    await repaintA;
    await flush();
  }
  { // carried per-row pingCodes vs direct choose -> no measurement
    const w = await decisionWindow(region, h => h.chip.onclick({ stopPropagation() {} }));
    w.fetchB.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await flush();
    w.h.nlRow.onclick(); // direct choose
    await flush();
    await settleWindow(w);
    ok(w.h.state.pingCalls.length === 0 &&
       JSON.stringify(w.h.state.setLocationCalls) === '["NL"]',
      'L-2R2: carried pingCodes dropped after a direct choose, choice stands');
  }
  { // deferred carried choice vs direct tap while the earlier save lands
    const run = async directTap => {
      const h = await freshList();
      const save = deferred();
      h.state.setLocationImpl = () => save.promise;
      h.nlRow.onclick(); // direct NL save in flight (busy)
      await flush();
      const fetchA = deferred();
      h.state.locationsQueue.push(() => fetchA.promise);
      const repaintA = h.paintMozillaLocations();
      h.deRow.onclick(); // stale tap: carried DE
      const fetchB = deferred();
      const decision = deferred();
      h.state.locationsQueue.push(() => fetchB.promise);
      h.state.guardianQueue.push(() => decision.promise);
      const repaintB = h.paintMozillaLocations();
      fetchB.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
      await flush();
      decision.resolve(h.account);
      await repaintB;
      await flush(); // carried DE deferred behind the NL save
      if (directTap) h.nlRow.onclick(); // direct tap during the wait (busy-refused, still intent)
      save.resolve();
      await flush();
      fetchA.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
      await repaintA;
      await flush();
      return h.state.setLocationCalls;
    };
    assert.deepStrictEqual(await run(false), ['NL', 'DE']);
    ok(true, 'L-2R2: deferred carried choice applies after the save when nothing intervenes');
    assert.deepStrictEqual(await run(true), ['NL']);
    ok(true, 'L-2R2: direct tap during the deferred wait invalidates the carried choice');
  }

  // ===== BUILD 2066 HA: M-1R2 sign-out completion retires reconnect =====
  /* Real reconnect policy evaluated in the panel harness context
   * so its timer/wasLive are the very state sign-out retires. */
  function combinedReconnect(h, src) {
    const st = { timerFn: null, toggleCalls: 0 };
    h.sandbox.setTimeout = fn => { st.timerFn = fn; return 42; };
    h.sandbox.clearTimeout = () => { st.timerFn = null; };
    h.sandbox.settingGet = k => (k === 'autoReconnect' ? true : k === 'reconnectAttempts' ? 3 : 10);
    h.sandbox.ENGINE_LABEL = { mozilla: 'Mozilla' };
    h.sandbox.toggleConnect = async () => { st.toggleCalls++; };
    const rec = vm.runInContext((src || reconnectSrc) +
      '\n;({ autoReconnectOnWord, autoReconnectState, autoReconnectWasLive, userStoppedEngine });',
      h.sandbox);
    return { rec, st };
  }
  {
    const h = await freshList();
    const { rec, st } = combinedReconnect(h);
    rec.autoReconnectWasLive.mozilla = true;
    h.sandbox.engineState.set('mozilla', 'Failed');
    rec.autoReconnectOnWord('mozilla', 'Failed'); // timer scheduled, delay outlives delete
    ok(typeof st.timerFn === 'function' && rec.autoReconnectState.engine === 'mozilla',
      'M-1R2 setup: auto-reconnect timer pending before sign-out');
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push(signedOutStatus);
    await h.mozillaSignOut();
    await flush();
    ok(st.timerFn === null && rec.autoReconnectState.timer === null &&
       rec.autoReconnectState.engine === null && rec.autoReconnectState.attempts === 0,
      'M-1R2: sign-out completion cancels the pending Mozilla reconnect timer');
    ok(rec.autoReconnectWasLive.mozilla === undefined && rec.userStoppedEngine.mozilla === true,
      'M-1R2: sign-out completion clears wasLive and marks user-stopped');
    rec.autoReconnectOnWord('mozilla', 'Failed'); // Failed word after completion
    ok(st.timerFn === null && st.toggleCalls === 0,
      'M-1R2: Failed word after sign-out schedules no re-dial vs the deleted account');
  }
  {
    /* Another engine's pending timer is not Mozilla's to cancel. */
    const h = await freshList();
    const { rec, st } = combinedReconnect(h);
    rec.autoReconnectWasLive.mozilla = true;
    rec.autoReconnectState.timer = 42;
    rec.autoReconnectState.engine = 'lantern';
    rec.autoReconnectState.attempts = 1;
    st.timerFn = () => {};
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push(signedOutStatus);
    await h.mozillaSignOut();
    await flush();
    ok(rec.autoReconnectState.timer === 42 && rec.autoReconnectState.engine === 'lantern' &&
       typeof st.timerFn === 'function',
      'M-1R2: sign-out leaves another engine\'s pending timer untouched');
    ok(rec.autoReconnectWasLive.mozilla === undefined,
      'M-1R2: wasLive still cleared when the timer belongs to another engine');
  }
  {
    /* Failed sign-out: reconnect state exactly as it was. */
    const h = await freshList();
    const { rec, st } = combinedReconnect(h);
    rec.autoReconnectWasLive.mozilla = true;
    h.sandbox.engineState.set('mozilla', 'Failed');
    rec.autoReconnectOnWord('mozilla', 'Failed');
    h.state.signOutImpl = async () => { throw new Error('delete failed'); };
    h.state.locationsQueue.push(listOf(
      [loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await assert.rejects(h.mozillaSignOut(), /delete failed/);
    await flush();
    ok(typeof st.timerFn === 'function' && rec.autoReconnectWasLive.mozilla === true &&
       !rec.userStoppedEngine.mozilla,
      'M-1R2: failed sign-out leaves timer + wasLive untouched (account still exists)');
  }

  // ===== BUILD 2067 A2-L1: account paint generation epoch =====
  /* Real paintMozillaSignedOutControls + paintMozillaAccount and
   * the Account-page sibling paintAccountMozilla, extracted from
   * app.js and driven under a fake card + stub CTRLS. The epoch
   * declaration itself is source-locked above; the harness
   * declares the same two state vars the painters close over. */
  const acctPaintSrc = extractFn('function paintMozillaSignedOutControls()',
    '/* The Connect button mirrors');
  const acctPageSrc = extractFn('async function paintAccountMozilla()',
    'function wireControls()');
  const signedInStatus = { active_account: { email: 'a@example.com' }, pass_expires_at: 9999999999 };
  function makeAccountHarness(acctSrc, pageSrc) {
    const fr = { innerHTML: '' };
    const card = { querySelector: sel => (sel === '.footrow' ? fr : null) };
    const els = {};
    for (const id of ['acct-moz-pill', 'acct-moz-pill-txt', 'acct-moz-title',
      'acct-moz-note', 'acct-moz-sub', 'acct-moz-relay']) {
      els[id] = { textContent: '', className: '' };
    }
    const st = {
      guardianQueue: [], guardianCalls: 0, cards: [], heroes: [],
      guardianPanels: [], bootstrap: [], cardPresent: true,
    };
    const sandbox = {
      console, setTimeout, clearTimeout,
      currentScreen: 'mozilla',
      mozillaSigningOut: false,
      document: {
        querySelectorAll: () => [],
        getElementById: id => els[id] || null,
      },
      cardByHead: () => (st.cardPresent ? card : null),
      wireChipbtns: () => {},
      disableWithReason: () => {},
      setCard: (c, head, title, body) => st.cards.push({ head, title, body }),
      setHeroSub: m => st.heroes.push(m),
      paintGuardianPanel: s2 => st.guardianPanels.push(s2),
      paintMozillaError: () => {},
      paintMozillaBootstrapCard: s2 => st.bootstrap.push(s2),
      krowVal: () => null,
      window: { EmberControllers: { mozillaPassFreshEnough: () => true } },
      CTRLS: { mozilla: {
        ensureCoreRunning: async () => {},
        guardianStatus: async () => {
          st.guardianCalls++;
          const item = st.guardianQueue.length ? st.guardianQueue.shift() : signedOutStatus;
          if (item instanceof Error) throw item;
          return typeof item === 'function' ? item() : item;
        },
      } },
    };
    vm.createContext(sandbox);
    const api = vm.runInContext(
      "let mozillaAccountState = 'unknown';\nlet mozillaAccountPaintGen = 0;\n" +
      (acctSrc || acctPaintSrc) + '\n' + (pageSrc || acctPageSrc) +
      '\n;({ paintMozillaAccount, paintAccountMozilla,' +
      ' getState: () => mozillaAccountState,' +
      ' getGen: () => mozillaAccountPaintGen,' +
      ' bumpGen: () => ++mozillaAccountPaintGen });', sandbox);
    return { ...api, st, fr, els, sandbox };
  }
  const lastCard = h => h.st.cards[h.st.cards.length - 1];

  { // normal paint still lands (signed in, then signed out)
    const h = makeAccountHarness();
    h.st.guardianQueue.push(signedInStatus);
    await h.paintMozillaAccount();
    ok(lastCard(h).head === 'Signed in' && h.getState() === 'signed-in',
      'A2-L1 normal: signed-in paint lands and sets state');
    h.st.guardianQueue.push(signedOutStatus);
    await h.paintMozillaAccount();
    ok(lastCard(h).head === 'Not signed in' && h.getState() === 'not-signed-in',
      'A2-L1 normal: signed-out paint lands and sets state');
  }
  { // THE A2-L1 race: held pre-sign-out poll paint resolves after sign-out repaint
    const h = makeAccountHarness();
    const held = deferred();
    h.st.guardianQueue.push(() => held.promise); // poll read, signed-in snapshot
    const pollPaint = h.paintMozillaAccount();
    await flush();
    assert.strictEqual(h.st.guardianCalls, 1, 'held poll paint issued its status read');
    h.sandbox.mozillaSigningOut = true; // sign-out starts: flag + epoch bump
    h.bumpGen();
    h.st.guardianQueue.push(signedOutStatus);
    await h.paintMozillaAccount({ fromSignOut: true }); // sign-out's own repaint
    ok(lastCard(h).head === 'Not signed in' && h.getState() === 'not-signed-in',
      'A2-L1 setup: sign-out repaint paints signed-out');
    held.resolve(signedInStatus); // stale snapshot lands late
    await pollPaint;
    await flush();
    ok(lastCard(h).head === 'Not signed in' && h.getState() === 'not-signed-in',
      'A2-L1: held pre-sign-out paint does not paint Signed in or set signed-in state after sign-out');
    ok(h.st.heroes[h.st.heroes.length - 1].includes('not signed in') &&
       h.st.guardianPanels[h.st.guardianPanels.length - 1] === signedOutStatus,
      'A2-L1: held paint touches neither hero nor guardian panel');
  }
  { // poll paint STARTING during sign-out refuses, cannot outrank sign-out repaint
    const h = makeAccountHarness();
    h.sandbox.mozillaSigningOut = true;
    const held = deferred();
    h.st.guardianQueue.push(() => held.promise);
    const signOutPaint = h.paintMozillaAccount({ fromSignOut: true });
    await flush();
    h.fr.innerHTML = 'marker';
    await h.paintMozillaAccount(); // 2 s poll tick during the delete
    ok(h.st.guardianCalls === 1 && h.fr.innerHTML === 'marker',
      'A2-L1: poll paint during sign-out refuses (no status read, no footrow rebuild, no epoch bump)');
    held.resolve(signedOutStatus);
    await signOutPaint;
    ok(lastCard(h).head === 'Not signed in' && h.getState() === 'not-signed-in',
      'A2-L1: sign-out repaint still lands after the refused poll tick');
  }
  { // overlapping paints last-started-wins; post-sign-in repaint lands over held poll
    const h = makeAccountHarness();
    const held = deferred();
    h.st.guardianQueue.push(() => held.promise); // pre-sign-in poll, signed-out snapshot
    const pollPaint = h.paintMozillaAccount();
    await flush();
    h.st.guardianQueue.push(signedInStatus);
    await h.paintMozillaAccount(); // post-sign-in repaint (sign-in caller shape)
    ok(lastCard(h).head === 'Signed in' && h.getState() === 'signed-in',
      'A2-L1: post-sign-in paint lands signed-in');
    held.resolve(signedOutStatus);
    await pollPaint;
    await flush();
    ok(lastCard(h).head === 'Signed in' && h.getState() === 'signed-in',
      'A2-L1: held older paint cannot overwrite the newer signed-in paint (last-started-wins)');
  }
  { // stale failure must not paint Unknown over a newer paint
    const h = makeAccountHarness();
    const held = deferred();
    h.st.guardianQueue.push(() => held.promise);
    const stalePaint = h.paintMozillaAccount();
    await flush();
    h.st.guardianQueue.push(signedOutStatus);
    await h.paintMozillaAccount();
    held.reject(new Error('core went away'));
    await stalePaint;
    await flush();
    ok(lastCard(h).head === 'Not signed in' && h.getState() === 'not-signed-in' &&
       !h.st.cards.some(c => c.head === 'Unknown'),
      'A2-L1: superseded paint failure paints no Unknown over the newer truth');
  }
  { // missing card consumes no epoch; in-flight paint still lands
    const h = makeAccountHarness();
    const held = deferred();
    h.st.guardianQueue.push(() => held.promise);
    const paint = h.paintMozillaAccount();
    await flush();
    const gen = h.getGen();
    h.st.cardPresent = false;
    await h.paintMozillaAccount(); // navigated away: no card
    ok(h.getGen() === gen && h.st.guardianCalls === 1,
      'A2-L1: card-missing paint returns without bumping the epoch');
    h.st.cardPresent = true;
    held.resolve(signedInStatus);
    await paint;
    ok(lastCard(h).head === 'Signed in' && h.getState() === 'signed-in',
      'A2-L1: in-flight paint still lands after a card-missing no-op call');
  }
  { // Account-page sibling shares epoch + refusal
    const h = makeAccountHarness();
    const held = deferred();
    h.st.guardianQueue.push(() => held.promise); // held Account-page read, signed-in
    const pagePaint = h.paintAccountMozilla();
    await flush();
    h.sandbox.mozillaSigningOut = true;
    h.bumpGen(); // sign-out start
    const callsBefore = h.st.guardianCalls;
    await h.paintAccountMozilla(); // refused during delete
    ok(h.st.guardianCalls === callsBefore,
      'A2-L1 sibling: Account-page paint refuses during sign-out');
    h.st.guardianQueue.push(signedOutStatus);
    await h.paintMozillaAccount({ fromSignOut: true });
    held.resolve(signedInStatus);
    await pagePaint;
    await flush();
    ok(h.getState() === 'not-signed-in' && h.els['acct-moz-pill-txt'].textContent === '',
      'A2-L1 sibling: held pre-sign-out Account paint sets neither state nor pill after sign-out');
    h.sandbox.mozillaSigningOut = false;
    h.st.guardianQueue.push(signedOutStatus);
    await h.paintAccountMozilla();
    ok(h.els['acct-moz-pill-txt'].textContent === 'Not signed in' && h.getState() === 'not-signed-in',
      'A2-L1 sibling: normal Account-page paint still lands');
  }
  { // BUILD 2067 FB ADV-4: held paint resolving after navigating away writes no hero suffix under the new screen
    const h = makeAccountHarness();
    const held = deferred();
    h.st.guardianQueue.push(() => held.promise);
    const paint = h.paintMozillaAccount(); // started on mozilla
    await flush();
    h.sandbox.currentScreen = 'home'; // navigated away mid-read
    held.resolve(signedInStatus);
    await paint;
    await flush();
    ok(h.st.heroes.length === 0,
      'ADV-4: held Mozilla paint writes no hero suffix under the navigated-to screen');
    ok(lastCard(h).head === 'Signed in' && h.getState() === 'signed-in',
      'ADV-4: card/state paint unchanged after navigating away (global truth)');
    // Same-screen paint still writes its suffix.
    h.sandbox.currentScreen = 'mozilla';
    h.st.guardianQueue.push(signedOutStatus);
    await h.paintMozillaAccount();
    ok(h.st.heroes.length === 1 &&
       h.st.heroes[0].includes('not signed in'),
      'ADV-4: same-screen paint still writes the hero suffix');
    // Held failure after navigating away: no hero write either.
    const heldFail = deferred();
    h.st.guardianQueue.push(() => heldFail.promise);
    const failPaint = h.paintMozillaAccount();
    await flush();
    h.sandbox.currentScreen = 'v2ray';
    heldFail.reject(new Error('core went away'));
    await failPaint;
    await flush();
    ok(h.st.heroes.length === 1 && lastCard(h).head === 'Unknown',
      'ADV-4: held failed paint writes no hero suffix under the new screen, card still Unknown');
    // Away and back to Mozilla: the suffix is that screen's own.
    h.sandbox.currentScreen = 'mozilla';
    const heldBack = deferred();
    h.st.guardianQueue.push(() => heldBack.promise);
    const backPaint = h.paintMozillaAccount();
    await flush();
    h.sandbox.currentScreen = 'home';
    h.sandbox.currentScreen = 'mozilla';
    heldBack.resolve(signedInStatus);
    await backPaint;
    ok(h.st.heroes[h.st.heroes.length - 1].includes('signed in as'),
      'ADV-4: away-and-back paint writes the Mozilla suffix on Mozilla');
    // Account sibling: no hero write ever; card/state land after navigating away.
    const h2 = makeAccountHarness();
    h2.sandbox.currentScreen = 'account';
    const heldAcct = deferred();
    h2.st.guardianQueue.push(() => heldAcct.promise);
    const acctPaint = h2.paintAccountMozilla();
    await flush();
    h2.sandbox.currentScreen = 'home';
    heldAcct.resolve(signedInStatus);
    await acctPaint;
    await flush();
    ok(h2.st.heroes.length === 0 &&
       h2.els['acct-moz-pill-txt'].textContent === 'Signed in' &&
       h2.getState() === 'signed-in',
      'ADV-4 sibling: held Account paint writes no hero suffix, card/state unchanged');
  }
  { // BUILD 2067 GB ADV2-4: template card neutral pre-read; held paint asserts nothing, landed paints still assert
    const tpl = JSON.parse(fs.readFileSync(path.join(ROOT, 'renderer', 'templates.json'), 'utf8'));
    const acctHtmlStart = app.indexOf('function accountHTML()');
    const acctHtmlEnd = app.indexOf('function stopMozillaStatusPolling()', acctHtmlStart);
    assert.ok(acctHtmlStart > 0 && acctHtmlEnd > acctHtmlStart, 'accountHTML region located');
    const acctHtml = app.slice(acctHtmlStart, acctHtmlEnd);
    const neutralPreRead = (mozTpl, acctSrc) => {
      const card = /Firefox account<\/span><span class="tag">([^<]*)<\/span><\/div>\s*<div class="big">([^<]*)<\/div>/.exec(mozTpl);
      return !!card && card[1] === 'Unknown' && card[2] === 'Account state unknown' &&
        !/Not signed in/.test(mozTpl) &&
        acctSrc.includes('id="acct-moz-pill-txt">Unknown<') &&
        acctSrc.includes('id="acct-moz-title">Account state unknown<') &&
        !/Not signed in/.test(acctSrc);
    };
    ok(neutralPreRead(tpl.mozilla, acctHtml),
      'ADV2-4: Mozilla template + Account sibling assert no signed-out state pre-read (Unknown / Account state unknown)');
    ok(/<span class="chipbtn o">Sign in<\/span><span class="chipbtn">Prepare now<\/span><span class="chipbtn">Sign out<\/span>/.test(tpl.mozilla),
      'ADV2-4: template card controls unchanged (Sign in / Prepare now / Sign out present, none deadened)');
    // Held paint: nothing asserted until the read lands (the neutral
    // template is what shows meanwhile); then signed-in lands.
    const h = makeAccountHarness();
    const held = deferred();
    h.st.guardianQueue.push(() => held.promise);
    const paint = h.paintMozillaAccount();
    await flush();
    ok(h.st.cards.length === 0 && h.getState() === 'unknown',
      'ADV2-4: held account paint paints/sets nothing pre-read');
    held.resolve(signedInStatus);
    await paint;
    ok(lastCard(h).head === 'Signed in' && h.getState() === 'signed-in',
      'ADV2-4: landed signed-in paint still asserts Signed in');
    h.st.guardianQueue.push(signedOutStatus);
    await h.paintMozillaAccount();
    ok(lastCard(h).head === 'Not signed in' && lastCard(h).title === 'Not signed in' &&
       h.getState() === 'not-signed-in',
      'ADV2-4: landed signed-out paint still asserts Not signed in (post-read only)');
    // Negative controls: re-baking either pre-read assertion must
    // fail the neutrality predicate the real templates pass.
    ok(!neutralPreRead(
      tpl.mozilla.replace('<div class="big">Account state unknown</div>',
        '<div class="big">Not signed in</div>'), acctHtml),
      'NEGATIVE CONTROL ADV2-4: re-baked Mozilla template big text fails the neutrality lock');
    ok(!neutralPreRead(tpl.mozilla,
      acctHtml.replace('id="acct-moz-title">Account state unknown<',
        'id="acct-moz-title">Not signed in<')),
      'NEGATIVE CONTROL ADV2-4: re-baked Account sibling title fails the neutrality lock');
  }
  { // sign-out integration: start bump + fromSignOut repaint; failure repaints account
    const h = await freshList();
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push(signedOutStatus);
    await h.mozillaSignOut();
    await flush();
    ok(h.sandbox.mozillaAccountPaintGen >= 1,
      'A2-L1 integration: sign-out bumps the account epoch');
    ok(h.state.accountPaintCalls.some(o => o && o.fromSignOut === true),
      'A2-L1 integration: sign-out repaint is the fromSignOut paint');
    const h2 = await freshList();
    h2.state.signOutImpl = async () => { throw new Error('delete failed'); };
    h2.state.locationsQueue.push(listOf(
      [loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await assert.rejects(h2.mozillaSignOut(), /delete failed/);
    await flush();
    ok(h2.state.accountPaintCalls.length === 1 && h2.state.accountPaintCalls[0] === null,
      'A2-L1 integration: failed sign-out repaints the account card (plain paint, flag cleared)');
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
      'mozillaSigningOut = true;\n    mozillaLocationsPaintGen++;\n    mozillaAccountPaintGen++; // BUILD 2067 (A2-L1): held account paints are stale from here\n    mozillaPendingIntent = null;\n    supersedeMozillaPing();',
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

  { // L-2R carry removed -> stale Stop resurrects auto-ping at B
    const mut = mutate(region,
      ': mozillaPendingIntent\n      ? { ...mozillaPendingIntent, gen: paintGen }\n      : null;',
      ': null;', 'L-2R carry');
    const h = await pingInFlight(mut);
    const staleStop = h.testBtn.onclick;
    const fetchA = deferred();
    h.state.locationsQueue.push(() => fetchA.promise);
    const repaintA = h.paintMozillaLocations();
    staleStop();
    const fetchB = deferred();
    h.state.locationsQueue.push(() => fetchB.promise);
    const repaintB = h.paintMozillaLocations();
    fetchB.resolve(listOf([loc('DE', 'Germany'), loc('NL', 'Netherlands')])); // stale
    await repaintB;
    await flush();
    ok(h.state.pingCalls.length === 2,
      'NEGATIVE CONTROL L-2R: without carry, second repaint resurrects auto-ping past stale Stop (lock detects it)');
    fetchA.resolve(listOf([loc('DE', 'Germany'), loc('NL', 'Netherlands')]));
    await repaintA;
    await flush();
  }
  { // M-1R sign-in refusal removed -> delete under live sign-in
    const mut = mutate(region, 'if (mozillaSignInFlight) {', 'if (false) {',
      'M-1R sign-in refusal');
    const h = await freshList(mut);
    h.sandbox.mozillaSignInFlight = new Promise(() => {});
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push(signedOutStatus);
    await h.mozillaSignOut();
    await flush();
    ok(h.state.signOutCalls === 1,
      'NEGATIVE CONTROL M-1R: without sign-in refusal, delete runs under a live sign-in (lock detects it)');
  }
  { // M-1R prepare refusal removed -> delete under live prepare
    const mut = mutate(region, 'if (mozillaPrepareFlights.size) {', 'if (false) {',
      'M-1R prepare refusal');
    const h = await freshList(mut);
    const prep = deferred();
    h.state.prepareImpl = () => prep.promise;
    const preparing = h.mozillaPrepareTracked({ force: true });
    await flush();
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push(signedOutStatus);
    await h.mozillaSignOut();
    await flush();
    ok(h.state.signOutCalls === 1,
      'NEGATIVE CONTROL M-1R: without prepare refusal, delete runs under a live prepare (lock detects it)');
    prep.resolve({ verdict: 'proceed' });
    await preparing;
    await flush();
  }
  { // M-1R toggleConnect guard removed -> prepare during sign-out
    const mut = mutate(toggleSrc,
      "if (engine === 'mozilla' && !wasConnected && mozillaSigningOut) {",
      'if (false) {', 'M-1R toggle guard');
    const h = toggleHarness(mut);
    h.sandbox.mozillaSigningOut = true;
    await h.toggleConnect('mozilla');
    ok(h.st.prepareCalls === 1,
      'NEGATIVE CONTROL M-1R: without funnel guard, Connect prepares during delete (lock detects it; post-prepare recheck still blocks the toggle)');
  }
  { // M-1R hero disable removed -> Connect looks tappable
    const mut = mutate(routeBarSrc,
      "const signOutBlocksConnect = barEng === 'mozilla' && mozillaSigningOut && !connected;",
      'const signOutBlocksConnect = false;', 'M-1R hero disable');
    const h = routeBarHarness(mut);
    h.sandbox.mozillaSigningOut = true;
    h.paintRouteBar('mozilla');
    ok(!h.els['route-connect'].classList.contains('dis'),
      'NEGATIVE CONTROL M-1R: without hero disable, Connect stays live-looking during delete (lock detects it)');
  }
  { // M-1R reconnect timer guard removed -> re-dial fires into delete
    const mut = mutate(reconnectSrc,
      "if (eng === 'mozilla' && mozillaSigningOut) return;\n    autoReconnectState.attempts++;",
      'autoReconnectState.attempts++;', 'M-1R reconnect timer guard');
    const h = reconnectHarness(mut);
    h.autoReconnectOnWord('mozilla', 'Failed');
    h.sandbox.mozillaSigningOut = true;
    h.st.timerFn();
    await flush();
    ok(h.st.toggleCalls === 1,
      'NEGATIVE CONTROL M-1R: without timer guard, reconnect fires during delete (lock detects it)');
  }

  { // L-2R2 epoch take-check removed -> carried DE overwrites direct NL
    const mut = mutate(region, 'if (intent.epoch !== mozillaIntentEpoch) return null;',
      '', 'L-2R2 epoch take-check');
    const w = await decisionWindow(mut, h => h.deRow.onclick());
    w.fetchB.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await flush();
    w.h.nlRow.onclick();
    await flush();
    await settleWindow(w);
    assert.deepStrictEqual(w.h.state.setLocationCalls, ['NL', 'DE']);
    ok(true, 'NEGATIVE CONTROL L-2R2: without epoch take-check, carried DE overwrites direct NL (lock detects it)');
  }
  { // L-2R2 direct choose bump removed -> same overwrite
    const mut = mutate(region, 'mozillaIntentEpoch++;\n    if (mozillaChooseBusy !== null)',
      'if (mozillaChooseBusy !== null)', 'L-2R2 choose bump');
    const w = await decisionWindow(mut, h => h.deRow.onclick());
    w.fetchB.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await flush();
    w.h.nlRow.onclick();
    await flush();
    await settleWindow(w);
    assert.deepStrictEqual(w.h.state.setLocationCalls, ['NL', 'DE']);
    ok(true, 'NEGATIVE CONTROL L-2R2: without choose epoch bump, carried DE overwrites direct NL (lock detects it)');
  }
  { // L-2R2 direct Test bump removed -> carried freshTest supersedes direct run
    const mut = mutate(region, 'if (direct) mozillaIntentEpoch++;', '',
      'L-2R2 direct Test bump');
    const w = await decisionWindow(mut, h => h.testBtn.onclick());
    w.h.state.guardianQueue.push(w.h.account, w.h.account); // direct gate, carried gate
    w.fetchB.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await flush();
    w.h.testBtn.onclick(); // direct Test, no epoch bump in the mutant
    await flush();
    await settleWindow(w);
    ok(w.h.state.pingCalls.length === 2 && w.h.state.pingCalls[0].opts.signal.aborted === true,
      'NEGATIVE CONTROL L-2R2: without direct Test bump, carried freshTest supersedes the direct run (lock detects it)');
  }
  { // L-2R2 decision-skip removed -> auto fallthrough resurrects past direct Stop
    const mut = mutate(region,
      'const directActedDuringDecision = mozillaIntentEpoch !== epochAtDecision;',
      'const directActedDuringDecision = false;', 'L-2R2 decision skip');
    const w = await decisionWindow(mut, h => h.testBtn.onclick());
    w.h.state.guardianQueue.push(w.h.account, w.h.account); // direct gate, auto gate
    w.fetchB.resolve(listOf([loc('DE', 'Germany'), loc('NL', 'Netherlands')])); // stale
    await flush();
    w.h.testBtn.onclick(); // direct Test
    await flush();
    w.h.testBtn.onclick(); // direct Stop
    await flush();
    await settleWindow(w);
    ok(w.h.state.pingCalls.length === 2,
      'NEGATIVE CONTROL L-2R2: without decision skip, auto fallthrough resurrects past direct Stop (lock detects it)');
  }
  { // L-2R2 deferred epoch recheck removed -> carried DE lands after direct tap
    const mut = mutate(region, 'mozillaIntentEpoch === epochAtDefer', 'true',
      'L-2R2 deferred recheck');
    const h = await freshList(mut);
    const save = deferred();
    h.state.setLocationImpl = () => save.promise;
    h.nlRow.onclick();
    await flush();
    const fetchA = deferred();
    h.state.locationsQueue.push(() => fetchA.promise);
    const repaintA = h.paintMozillaLocations();
    h.deRow.onclick();
    const fetchB = deferred();
    const decision = deferred();
    h.state.locationsQueue.push(() => fetchB.promise);
    h.state.guardianQueue.push(() => decision.promise);
    const repaintB = h.paintMozillaLocations();
    fetchB.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await flush();
    decision.resolve(h.account);
    await repaintB;
    await flush();
    h.nlRow.onclick(); // direct tap during the deferred wait
    save.resolve();
    await flush();
    assert.deepStrictEqual(h.state.setLocationCalls, ['NL', 'DE']);
    ok(true, 'NEGATIVE CONTROL L-2R2: without deferred recheck, carried DE lands after the direct tap (lock detects it)');
    fetchA.resolve(listOf([loc('DE', 'Germany', 40), loc('NL', 'Netherlands', 60)], freshNow()));
    await repaintA;
    await flush();
  }
  { // M-1R2 retire call removed -> timer survives completed sign-out
    const mut = mutate(region, '      mozillaRetireAutoReconnect();\n', '',
      'M-1R2 retire call');
    const h = await freshList(mut);
    const { rec, st } = combinedReconnect(h);
    rec.autoReconnectWasLive.mozilla = true;
    h.sandbox.engineState.set('mozilla', 'Failed');
    rec.autoReconnectOnWord('mozilla', 'Failed');
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push(signedOutStatus);
    await h.mozillaSignOut();
    await flush();
    ok(typeof st.timerFn === 'function' && rec.autoReconnectWasLive.mozilla === true,
      'NEGATIVE CONTROL M-1R2: without retire, timer + wasLive survive sign-out and re-dial (lock detects it)');
  }

  { // A2-L1 success guard removed -> held poll paints Signed in over signed-out
    const mut = mutate(acctPaintSrc,
      'if (!paintCurrent()) return;\n    if (typeof paintGuardianPanel',
      'if (typeof paintGuardianPanel', 'A2-L1 success guard');
    const h = makeAccountHarness(mut);
    const held = deferred();
    h.st.guardianQueue.push(() => held.promise);
    const pollPaint = h.paintMozillaAccount();
    await flush();
    h.sandbox.mozillaSigningOut = true;
    h.bumpGen();
    h.st.guardianQueue.push(signedOutStatus);
    await h.paintMozillaAccount({ fromSignOut: true });
    held.resolve(signedInStatus);
    await pollPaint;
    await flush();
    ok(lastCard(h).head === 'Signed in' && h.getState() === 'signed-in',
      'NEGATIVE CONTROL A2-L1: without the generation guard, held poll paints Signed in over signed-out (lock detects it)');
  }
  { // A2-L1 refusal removed -> poll during delete outranks sign-out repaint
    const mut = mutate(acctPaintSrc,
      'if (mozillaSigningOut && !(opts && opts.fromSignOut)) return;',
      '', 'A2-L1 sign-out refusal');
    const h = makeAccountHarness(mut);
    h.sandbox.mozillaSigningOut = true;
    const held = deferred();
    h.st.guardianQueue.push(() => held.promise);
    const signOutPaint = h.paintMozillaAccount({ fromSignOut: true });
    await flush();
    h.st.guardianQueue.push(signedInStatus); // pre-delete snapshot
    await h.paintMozillaAccount(); // poll tick during delete, now allowed + newer gen
    held.resolve(signedOutStatus);
    await signOutPaint;
    await flush();
    ok(lastCard(h).head === 'Signed in' && h.getState() === 'signed-in',
      'NEGATIVE CONTROL A2-L1: without the refusal, a poll paint during sign-out outranks the sign-out repaint (lock detects it)');
  }
  { // A2-L1 catch guard removed -> stale failure paints Unknown
    const mut = mutate(acctPaintSrc,
      'if (!paintCurrent()) return;\n    if (typeof paintGuardianPanel === \'function\') paintGuardianPanel(null);',
      'if (typeof paintGuardianPanel === \'function\') paintGuardianPanel(null);',
      'A2-L1 catch guard');
    const h = makeAccountHarness(mut);
    const held = deferred();
    h.st.guardianQueue.push(() => held.promise);
    const stalePaint = h.paintMozillaAccount();
    await flush();
    h.st.guardianQueue.push(signedOutStatus);
    await h.paintMozillaAccount();
    held.reject(new Error('core went away'));
    await stalePaint;
    await flush();
    ok(lastCard(h).head === 'Unknown',
      'NEGATIVE CONTROL A2-L1: without the catch guard, stale failure paints Unknown over the newer truth (lock detects it)');
  }
  { // A2-L1 sibling guard removed -> held Account paint sets signed-in after sign-out
    const mut = mutate(acctPageSrc,
      'if (!paintCurrent()) return; // A2-L1: superseded snapshot paints/sets nothing',
      '', 'A2-L1 sibling guard');
    const h = makeAccountHarness(null, mut);
    const held = deferred();
    h.st.guardianQueue.push(() => held.promise);
    const pagePaint = h.paintAccountMozilla();
    await flush();
    h.sandbox.mozillaSigningOut = true;
    h.bumpGen();
    h.st.guardianQueue.push(signedOutStatus);
    await h.paintMozillaAccount({ fromSignOut: true });
    held.resolve(signedInStatus);
    await pagePaint;
    await flush();
    ok(h.getState() === 'signed-in' && h.els['acct-moz-pill-txt'].textContent === 'Signed in',
      'NEGATIVE CONTROL A2-L1 sibling: without the shared guard, held Account paint resurrects signed-in (lock detects it)');
  }
  { // ADV-4 screen gate removed -> held paint writes hero under new screen
    const mut = mutate(acctPaintSrc,
      'if (currentScreen === paintScreen) setHeroSub(suffix);',
      'setHeroSub(suffix);', 'ADV-4 hero screen gate');
    const h = makeAccountHarness(mut);
    const held = deferred();
    h.st.guardianQueue.push(() => held.promise);
    const paint = h.paintMozillaAccount();
    await flush();
    h.sandbox.currentScreen = 'home';
    held.resolve(signedInStatus);
    await paint;
    await flush();
    ok(h.st.heroes.length === 1 &&
       h.st.heroes[0].includes('signed in as'),
      'NEGATIVE CONTROL ADV-4: without the screen gate, held paint writes the Mozilla suffix under Home (lock detects it)');
  }
  { // A2-L1 sign-out start bump removed -> epoch never moves at delete start
    const mut = mutate(region,
      'mozillaAccountPaintGen++; // BUILD 2067 (A2-L1): held account paints are stale from here',
      '', 'A2-L1 sign-out bump');
    const h = await freshList(mut);
    const gate = deferred();
    h.state.signOutImpl = () => gate.promise;
    const signingOut = h.mozillaSignOut();
    await flush();
    ok(h.sandbox.mozillaAccountPaintGen === 0,
      'NEGATIVE CONTROL A2-L1: without the sign-out bump, held account paints stay current during the delete (lock detects it)');
    h.state.locationsQueue.push(listOf([]));
    h.state.guardianQueue.push(signedOutStatus);
    gate.resolve(1);
    await signingOut;
    await flush();
  }

  console.log('\nALL', n, 'CHECKS PASS');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
