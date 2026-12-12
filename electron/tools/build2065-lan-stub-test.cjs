'use strict';
/* BUILD 2065 Lantern regression locks (owner PC verdict:
 * "Lantern connected before, now only errors") + fix F2b
 * (adversarial2 L-1/L-2/L-3). The 2064 proof false-failed
 * working tunnels systematically:
 *  A no direct baseline (vendors filtered/unreachable
 *    direct) -> L-10 fail + disconnect;
 *  B direct IPv6 absent, tunnel exit dual-stack ->
 *    M-2R2 unbaselined-family fail, unfixable by retry;
 *  C daemon already connected at entry -> baseline read
 *    through the tunnel, exit == baseline read as direct.
 * 2065 lanes, tightened by F2b: probed stamped only for a
 * dedicated vendor that SETTLED within the same bound the
 * exit read gets, and only honoured when that same vendor
 * answers post-connect (dedicated); counter lane brackets
 * ONE 64 KiB bulk fetch requiring >=32768 down / >=512 up
 * in 9 s (was 2048 total over a 12 s vendor window);
 * pairs-empty honours probed evidence (L-3a);
 * already-connected + unavailable counter evidence is
 * inconclusive, never a disconnect on a lying error (L-3b).
 * BUILD 2066 (strict A-L1/A-L2/A-L3 locks added here +
 * controller-level in lantern2060): only a confirmed
 * 'disconnected' entry word permits a baseline read (entry
 * read failure / connecting discards it, never disconnects
 * a working session on a through-tunnel baseline);
 * proof-fail disconnect failure is surfaced truthfully,
 * never claimed disconnected; fieldless adapter stats are
 * counter-unavailable/inconclusive, never bypass evidence.
 * BUILD 2066 fix LM-1 (adversarial): proof-fail teardown
 * polls the daemon word in BOTH branches (success POST
 * resolve alone never claims disconnected), floating
 * connect re-up is re-disconnected, gen guard both
 * branches, unknown paints may-live — locks here +
 * lantern2060 R14-R19.
 * Run: node electron/tools/build2065-lan-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
const ctrl = fs.readFileSync(path.join(ROOT, 'renderer/controllers.js'), 'utf8');
const vStart = ctrl.indexOf('function normalizeExitIp');
const vEnd = ctrl.indexOf('async function systemExitIps', vStart);
check('verdict extractable', vStart >= 0 && vEnd > vStart);
const { lanternProofVerdict: verdict, lanternAdapterStatsUsable } =
  eval(ctrl.slice(vStart, vEnd) +
    ';({ lanternProofVerdict, lanternAdapterStatsUsable })');
const B4 = '203.0.113.7', E4 = '198.51.100.9', B6 = '2001:db8::1', E6 = '2001:db8::2';
const bulk = (down, up, windowMs) =>
  ({ fetchOk: true, downBytes: down, upBytes: up, windowMs: windowMs ?? 1200 });
const BULK_OK = bulk(70000, 3000);

/* --- Mode A: no baseline --- */
check('A no baseline + bulk counter delta -> pass (working tunnel, filtered direct)',
  verdict({ fetchOk: true, baselineIps: { probed: [] },
    exitIps: { 4: E4 }, counter: BULK_OK }).ok === true);
check('A NEG no baseline + keepalive-scale delta -> fail (2065 2048 lane is dead)',
  verdict({ fetchOk: true, baselineIps: { probed: [] },
    exitIps: { 4: E4 }, counter: bulk(2048, 2048) }).ok === false &&
  verdict({ fetchOk: true, baselineIps: { probed: [] },
    exitIps: { 4: E4 }, adapterDeltaBytes: 999999 }).ok === false);
check('A NEG no baseline + no counter evidence -> fail by name (L-10 kept)',
  verdict({ fetchOk: true, baselineIps: {}, exitIps: { 4: E4 } }).ok === false &&
  /direct exit IP could not be read/.test(verdict({ fetchOk: true,
    baselineIps: {}, exitIps: { 4: E4 } }).reason));
check('A counter boundaries: down 32767/32768, up 511/512, window 9000/9001',
  verdict({ fetchOk: true, baselineIps: {}, exitIps: { 4: E4 },
    counter: bulk(32767, 3000) }).ok === false &&
  verdict({ fetchOk: true, baselineIps: {}, exitIps: { 4: E4 },
    counter: bulk(32768, 512, 9000) }).ok === true &&
  verdict({ fetchOk: true, baselineIps: {}, exitIps: { 4: E4 },
    counter: bulk(70000, 511) }).ok === false &&
  verdict({ fetchOk: true, baselineIps: {}, exitIps: { 4: E4 },
    counter: bulk(70000, 3000, 9001) }).ok === false);
check('A NEG bulk fetch failed + huge delta -> fail (background cannot launder)',
  verdict({ fetchOk: true, baselineIps: {}, exitIps: { 4: E4 },
    counter: { fetchOk: false, downBytes: 999999, upBytes: 999999, windowMs: 100 } }).ok === false);
check('A vendors settled-failed direct (probed) + same vendor answers exit -> pass, no counter',
  verdict({ fetchOk: true, baselineIps: { probed: [4, 6] },
    exitIps: { 4: E4, dedicated: [4] } }).ok === true);
check('A NEG probed but exit only via trace (dedicated missing) -> fail without counter',
  verdict({ fetchOk: true, baselineIps: { probed: [4, 6] },
    exitIps: { 4: E4, dedicated: [] } }).ok === false &&
  verdict({ fetchOk: true, baselineIps: { probed: [4, 6] },
    exitIps: { 4: E4, dedicated: [] }, counter: BULK_OK }).ok === true);
check('A NEG dedicated answers but family never genuinely probed -> fail without counter',
  verdict({ fetchOk: true, baselineIps: { probed: [] },
    exitIps: { 4: E4, dedicated: [4] } }).ok === false);
check('A adapter unidentified + vendors unprobed -> fail naming BOTH gaps',
  (() => { const v = verdict({ fetchOk: true, baselineIps: { probed: [] },
      exitIps: { 4: E4, dedicated: [4] }, counter: { unavailable: true } });
    return v.ok === false && /direct exit IP could not be read/.test(v.reason) &&
      /adapter counters are unavailable/.test(v.reason); })());

/* --- Mode B: unbaselined family, paired anchor --- */
check('B v6 probed-unreachable + dedicated answers + v4 changed -> pass',
  verdict({ fetchOk: true, baselineIps: { 4: B4, probed: [4, 6] },
    exitIps: { 4: E4, 6: E6, dedicated: [4, 6] } }).ok === true);
check('B mirror v4 probed-unreachable + dedicated answers + v6 changed -> pass',
  verdict({ fetchOk: true, baselineIps: { 6: B6, probed: [4, 6] },
    exitIps: { 6: E6, 4: E4, dedicated: [4, 6] } }).ok === true);
check('B NEG probed but v6 exit trace-only (api6 still filtered) -> fail without counter',
  verdict({ fetchOk: true, baselineIps: { 4: B4, probed: [4, 6] },
    exitIps: { 4: E4, 6: E6, dedicated: [4] } }).ok === false &&
  verdict({ fetchOk: true, baselineIps: { 4: B4, probed: [4, 6] },
    exitIps: { 4: E4, 6: E6, dedicated: [4] }, counter: BULK_OK }).ok === true);
check('B NEG unbaselined NOT probed, no counter -> fail (M-2R2 preserved)',
  verdict({ fetchOk: true, baselineIps: { 4: B4, probed: [4] },
    exitIps: { 4: E4, 6: E6, dedicated: [4, 6] } }).ok === false &&
  /no IPv6 baseline/.test(verdict({ fetchOk: true, baselineIps: { 4: B4 },
    exitIps: { 4: E4, 6: E6 } }).reason));
check('B unbaselined not probed + bulk counter -> pass',
  verdict({ fetchOk: true, baselineIps: { 4: B4 },
    exitIps: { 4: E4, 6: E6 }, counter: BULK_OK }).ok === true);

/* --- L-3a: family-split / v6-only pairs-empty --- */
check('L-3a baseline{4} + exit{6 probed+dedicated} -> pass (pairs-empty probed)',
  verdict({ fetchOk: true, baselineIps: { 4: B4, probed: [4, 6] },
    exitIps: { 6: E6, dedicated: [6] } }).ok === true);
check('L-3a no baseline + exit{6 probed+dedicated} -> pass (v6-only)',
  verdict({ fetchOk: true, baselineIps: { probed: [4, 6] },
    exitIps: { 6: E6, dedicated: [6] } }).ok === true);
check('L-3a NEG baseline{4} + exit{6} not probed -> fail family-split; counter rescues',
  verdict({ fetchOk: true, baselineIps: { 4: B4, probed: [4] },
    exitIps: { 6: E6, dedicated: [6] } }).ok === false &&
  /different IP families/.test(verdict({ fetchOk: true,
    baselineIps: { 4: B4, probed: [4] },
    exitIps: { 6: E6, dedicated: [6] } }).reason) &&
  verdict({ fetchOk: true, baselineIps: { 4: B4, probed: [4] },
    exitIps: { 6: E6, dedicated: [6] }, counter: BULK_OK }).ok === true);
check('L-3a NEG one exit family probed, other not -> fail without counter',
  verdict({ fetchOk: true, baselineIps: { probed: [6] },
    exitIps: { 4: E4, 6: E6, dedicated: [4, 6] } }).ok === false);

/* --- L-3b / Mode C: already connected --- */
const AC = { alreadyConnected: true };
check('C already-connected + bulk counter -> pass',
  verdict({ fetchOk: true, baselineIps: AC, exitIps: { 4: E4 },
    counter: BULK_OK }).ok === true);
check('L-3b already-connected + adapter unidentified -> inconclusive, honest reason',
  (() => { const v = verdict({ fetchOk: true, baselineIps: AC,
      exitIps: { 4: E4 }, counter: { unavailable: true } });
    return v.ok === false && v.inconclusive === true &&
      /already connected/.test(v.reason) &&
      /left up unverified/.test(v.reason) &&
      !/direct exit IP could not be read/.test(v.reason); })());
check('L-3b already-connected + bulk fetch failed -> inconclusive (not bypass evidence)',
  verdict({ fetchOk: true, baselineIps: AC, exitIps: { 4: E4 },
    counter: { fetchOk: false, downBytes: 0, upBytes: 0, windowMs: 8000 } })
    .inconclusive === true);
check('C NEG already-connected + bulk ok but counters idle -> fail, NOT inconclusive',
  (() => { const v = verdict({ fetchOk: true, baselineIps: AC,
      exitIps: { 4: E4 }, counter: bulk(300, 200) });
    return v.ok === false && !v.inconclusive && /bypassing/.test(v.reason); })());
check('C NEG already-connected + exit fetch failed -> fail, NOT inconclusive',
  (() => { const v = verdict({ fetchOk: false, baselineIps: AC,
      exitIps: {}, counter: { unavailable: true } });
    return v.ok === false && !v.inconclusive; })());
check('C NEG already-connected carries no probed stamp to pass on',
  verdict({ fetchOk: true, baselineIps: AC,
    exitIps: { 4: E4, dedicated: [4] } }).ok === false);

/* --- BUILD 2066 A-L1: unreadable/non-disconnected entry --- */
check('A-L1 entry unreadable + counter unavailable -> inconclusive, reason names entry (no already-connected claim)',
  (() => { const v = verdict({ fetchOk: true,
      baselineIps: { alreadyConnected: true, entryWord: 'unreadable' },
      exitIps: { 4: E4 }, counter: { unavailable: true } });
    return v.ok === false && v.inconclusive === true &&
      /entry status was "unreadable"/.test(v.reason) &&
      /not confirmed disconnected/.test(v.reason) &&
      !/already connected before/.test(v.reason) &&
      /left up unverified/.test(v.reason); })());
check('A-L1 entry connecting + bulk counter -> pass; entry error + idle counters -> bypass fail naming entry',
  verdict({ fetchOk: true,
    baselineIps: { alreadyConnected: true, entryWord: 'connecting' },
    exitIps: { 4: E4 }, counter: BULK_OK }).ok === true &&
  (() => { const v = verdict({ fetchOk: true,
      baselineIps: { alreadyConnected: true, entryWord: 'error' },
      exitIps: { 4: E4 }, counter: bulk(10, 10) });
    return v.ok === false && !v.inconclusive &&
      /entry status was "error"/.test(v.reason) &&
      /bypassing/.test(v.reason); })());
check('A-L1 NEG entry-unreadable + exit fetch failed -> fail, NOT inconclusive (no fetch-only keep)',
  (() => { const v = verdict({ fetchOk: false,
      baselineIps: { alreadyConnected: true, entryWord: 'unreadable' },
      exitIps: {}, counter: { unavailable: true } });
    return v.ok === false && !v.inconclusive; })());

/* --- BUILD 2066 A-L3: adapter-stats shape validation --- */
check('A-L3 usable stats: full integer shape only',
  lanternAdapterStatsUsable({ interfaceIndex: 7, upBytes: 0, downBytes: 0 }) === true &&
  lanternAdapterStatsUsable({ interfaceIndex: 7, upBytes: 5, downBytes: 9 }) === true);
check('A-L3 NEG fieldless/partial/malformed stats are NOT usable (never 0-movement evidence)',
  [{}, null, undefined, [], 'x', 7,
   { interfaceIndex: 7 }, { upBytes: 0, downBytes: 0 },
   { interfaceIndex: 7, upBytes: 0 },
   { interfaceIndex: 7, downBytes: 0 },
   { interfaceIndex: 0, upBytes: 0, downBytes: 0 },
   { interfaceIndex: -1, upBytes: 0, downBytes: 0 },
   { interfaceIndex: 7.5, upBytes: 0, downBytes: 0 },
   { interfaceIndex: '7', upBytes: 0, downBytes: 0 },
   { interfaceIndex: 7, upBytes: NaN, downBytes: 0 },
   { interfaceIndex: 7, upBytes: 0, downBytes: Infinity },
   { interfaceIndex: 7, upBytes: -1, downBytes: 0 },
   { interfaceIndex: 7, upBytes: 0.5, downBytes: 0 },
   { interfaceIndex: 7, upBytes: '0', downBytes: 0 },
  ].every(s => lanternAdapterStatsUsable(s) === false));

/* --- Honesty negative controls: counter never launders --- */
check('NEG unchanged paired exit + huge counter -> fail (direct evidence wins)',
  verdict({ fetchOk: true, baselineIps: { 4: B4, probed: [4, 6] },
    exitIps: { 4: B4, dedicated: [4] }, counter: bulk(999999, 999999) }).ok === false &&
  /did not change/.test(verdict({ fetchOk: true, baselineIps: { 4: B4 },
    exitIps: { 4: B4 }, counter: bulk(999999, 999999) }).reason));
check('NEG one family changed, other unchanged + counter -> fail',
  verdict({ fetchOk: true,
    baselineIps: { 4: B4, 6: B6, probed: [4, 6] },
    exitIps: { 4: E4, 6: B6, dedicated: [4, 6] },
    counter: bulk(999999, 999999) }).ok === false);
check('NEG fetch failed + counter -> fail; no exit read + counter -> fail',
  verdict({ fetchOk: false, baselineIps: {}, exitIps: { 4: E4 },
    counter: BULK_OK }).ok === false &&
  verdict({ fetchOk: true, baselineIps: {}, exitIps: {},
    counter: BULK_OK }).ok === false);
check('NEG counter-rescuable only where counter can decide',
  verdict({ fetchOk: true, baselineIps: {}, exitIps: { 4: E4 } })
    .counterRescuable === true &&
  !verdict({ fetchOk: true, baselineIps: { 4: B4 }, exitIps: { 4: B4 } })
    .counterRescuable &&
  !verdict({ fetchOk: false, baselineIps: {}, exitIps: {} }).counterRescuable &&
  !verdict({ fetchOk: true, baselineIps: {}, exitIps: { 4: E4 },
    counter: bulk(1, 1) }).counterRescuable);

/* --- Wiring tripwires --- */
check('C/A-L1 entry gate: ONLY confirmed disconnected reads a baseline; failure/connecting discards it',
  ctrl.includes("try { entryWord = await this._statusWord(); } catch { entryWord = ''; }") &&
  ctrl.includes("if (entryWord !== 'disconnected') {") &&
  ctrl.includes('baselineIps = { alreadyConnected: true, entryWord: namedEntry };') &&
  ctrl.includes("? entryWord : (entryWord ? 'unknown' : 'unreadable')") &&
  !ctrl.includes("const entryWord = await this._statusWord().catch(() => '');") &&
  !ctrl.includes("if (entryWord === 'connected')") &&
  !ctrl.includes('baselineIps = { probed: [4, 6] }'));
check('L-2 equal bound baseline+exit; retry missing-unsettled family; probed intersected',
  ctrl.includes('const LANTERN_PROBE_BOUND_MS = 10000;') &&
  ctrl.includes('baselineIps = await systemExitIps(LANTERN_PROBE_BOUND_MS);') &&
  ctrl.includes('const exitIps = await systemExitIps(LANTERN_PROBE_BOUND_MS);') &&
  ctrl.includes('const missingUnsettled = [4, 6].some(f => !baselineIps[f] &&') &&
  ctrl.includes('((!baselineIps[4] && !baselineIps[6]) || missingUnsettled)') &&
  ctrl.includes('baselineIps.probed.includes(f) &&') &&
  ctrl.includes('retryIps.probed.includes(f)') &&
  !ctrl.includes('systemExitIps(6000)') && !ctrl.includes('systemExitIps(12000)'));
check('L-1 counter lane: rescuable-gated bulk bracket (stats -> bulk -> stats -> verdict)',
  (() => {
    const i = ctrl.indexOf('if (verdict.counterRescuable) {');
    const j = ctrl.indexOf('const statsBefore', i);
    const k = ctrl.indexOf('LANTERN_COUNTER_FETCH_URL', j);
    const m = ctrl.indexOf('const statsAfter', k);
    const n = ctrl.indexOf('lanternProofVerdict({ ...base, counter })', m);
    return i >= 0 && j > i && k > j && m > k && n > m &&
      ctrl.includes("const LANTERN_COUNTER_FETCH_URL = 'https://speed.cloudflare.com/__down?bytes=65536';") &&
      ctrl.includes('statsAfter.interfaceIndex !== statsBefore.interfaceIndex');
  })());
check('L-3b inconclusive caller: no disconnect, unverified record after Connected set',
  (() => {
    const i = ctrl.indexOf('if (!proof.ok && proof.inconclusive) {');
    const j = ctrl.indexOf("engineState.set('lantern', 'Connected');", i);
    const k = ctrl.indexOf("recordUnprovenAdoption('lantern', 'lantern', proof.reason);", i);
    const d = ctrl.indexOf("await this._trackedDaemonPost('disconnect', '/vpn/disconnect').promise", i); // ADV-1/2 re-pin: tracked POST
    return i >= 0 && j > i && k > j && d > k &&
      ctrl.includes('return { ok: true, word, proof, unproven: true };');
  })());
check('Connected still stamped only after proof; proof failure still disconnects',
  ctrl.indexOf("engineState.set('lantern', 'Connected')") >
    ctrl.indexOf('await this._trafficProof(baselineIps, gen)') &&
  ctrl.includes("await this._trackedDaemonPost('disconnect', '/vpn/disconnect').promise")); // ADV-1/2 re-pin
check('A-L2 disconnect failure captured + status re-read; swallowed-disconnect shape is gone',
  ctrl.includes('.catch(e => { disconnectErr = e; });') &&
  ctrl.includes('let afterWord = \'\';') &&
  ctrl.includes("if (afterWord === 'connected') {") &&
  ctrl.includes('the session is still up and its traffic is NOT ') &&
  ctrl.includes("'confirmed disconnected. Disconnect it before relying on it.');") &&
  !ctrl.includes("await this.call('POST', '/vpn/disconnect', {}).catch(() => null);"));
/* BUILD 2066 fix LM-1 (adversarial): the proof-fail SUCCESS
 * branch claimed disconnected on POST resolve with no
 * re-read; the floating connect POST could re-up under
 * Failed; only the failure branch gen-checked; the unknown
 * branch painted Failed-over-may-live. Controller-level
 * locks are lantern2060 R14-R19 (+R12c re-pin); these are
 * the wiring tripwires. */
check('LM-1 both branches poll the daemon word; disconnected claimed only on observed read after connect settled',
  (() => {
    const i = ctrl.indexOf('const teardownDeadline = Date.now() +');
    const j = ctrl.indexOf('const settledAtReadStart = connectSettled;', i);
    const k = ctrl.indexOf('afterWord = await this._statusWord();', j);
    const m = ctrl.indexOf('if (settledAtReadStart) { confirmedDown = true; break; }', k);
    const n = ctrl.indexOf('if (confirmedDown) {', m);
    const claim = ctrl.indexOf('The session was disconnected instead of showing Connected.', n);
    return i >= 0 && j > i && k > j && m > k && n > m && claim > n &&
      ctrl.includes('(this.disconnectBudgetMs || LANTERN_DISCONNECT_BUDGET_MS)') &&
      !ctrl.includes('if (!disconnectErr) {');
  })());
check('LM-1 floating-connect re-up is re-disconnected (capped), never Failed-over-re-up',
  ctrl.includes('sawDisconnected && redisconnects < 3') &&
  ctrl.includes('re-upped to "') &&
  ctrl.includes('if (!disconnectErr) disconnectErr = reErr;'));
check('LM-1 gen guard after every teardown await + final check; catch respects stale/keepLanternWord',
  (() => {
    const i = ctrl.indexOf('const teardownDeadline = Date.now() +');
    const j = ctrl.indexOf('unconfirmed.keepLanternWord = true;', i);
    const block = ctrl.slice(i, j);
    const guards = (block.match(/this\._gen\.stale\(gen\)/g) || []).length;
    return guards >= 5 &&
      ctrl.includes('if (!this._gen.stale(gen)) engineState.set(\'lantern\', \'Idle\');') &&
      ctrl.includes('if (!(e && e.keepLanternWord) &&');
  })());
check('LM-1 unknown/unreadable paints may-live Connected, connecting paints Connecting, only daemon error paints Failed',
  ctrl.includes("paint = 'Connecting';") &&
  ctrl.includes('paint = lanternPaintWord(afterWord);') &&
  ctrl.includes("} else if (afterWord === 'error') {") &&
  ctrl.includes("paint = 'Connected';") &&
  ctrl.includes('the session may still come back up') &&
  !ctrl.includes("engineState.set('lantern', 'Failed');\n              throw new Error('Lantern reported connected"));
/* BUILD 2066 fix L-3R (adversarial round 2): _statusWord
 * noted unconditionally before the teardown gen check, so a
 * stale teardown read resolving 'connected' after a user
 * disconnect poisoned _vpnWord/running under Idle.
 * Behavioural locks are lantern2060 R20-R20e; these are the
 * wiring tripwires: capture before the call, note only
 * current-gen + no-newer-in-flight (L-3R2 shape), every
 * direct set is a sequence barrier, no unconditional note
 * remains. */
check('L-3R status note is gen+sequence checked; direct sets are barriers; no unconditional note',
  (() => {
    const i = ctrl.indexOf('async _statusRead() {');
    const cap = ctrl.indexOf('const gen = this._gen.capture();', i);
    const seq = ctrl.indexOf('const seq = ++this._statusSeq;', i);
    const call = ctrl.indexOf("const st = await this.call('GET', '/vpn/status');", i);
    const note = ctrl.indexOf('this._noteStatusWord(word, gen, seq);', i);
    return i >= 0 && cap > i && seq > cap && call > seq && note > call &&
      ctrl.includes('if (word && seq > this._statusNotedSeq &&') &&
      ctrl.includes('!this._gen.stale(gen)) {') &&
      ctrl.includes('const { st } = await this._statusRead();') &&
      ctrl.includes('const word = await lantern._statusWord();') &&
      (ctrl.match(/this\._setVpnWord\('disconnected'\);/g) || []).length >= 4 &&
      ctrl.includes('this._statusNotedSeq = this._statusSeq;') &&
      !ctrl.includes('return this._noteStatusWord(lanternStatusWord(st));') &&
      !ctrl.includes('lantern._noteStatusWord(word);') &&
      !ctrl.includes("this._vpnWord = 'disconnected';");
  })());
/* BUILD 2066 fix L-3R2 (adversarial round 3): newest-started-
 * wins pinned _vpnWord when the newest read failed/hung —
 * an older 'disconnected' read could never note. In-flight
 * set + pending candidate + settle release on EVERY settle
 * (failure rethrows after releasing); gen + noted watermark
 * guard the release; barrier clears pending. Behavioural
 * locks are lantern2060 R21-R21g. */
check('L-3R2 failed/hung newest read settle-releases pending older word, gen+watermark guarded',
  (() => {
    const i = ctrl.indexOf('async _statusRead() {');
    const add = ctrl.indexOf('this._statusInFlight.add(seq);', i);
    const call = ctrl.indexOf("const st = await this.call('GET', '/vpn/status');", i);
    const block = ctrl.slice(i, ctrl.indexOf('async _statusWord() {', i));
    const releases = (block.match(/this\._releasePendingStatusWord\(\);/g) || []).length;
    const deletes = (block.match(/this\._statusInFlight\.delete\(seq\);/g) || []).length;
    return i >= 0 && add > i && call > add && releases === 2 && deletes === 2 &&
      block.includes('} catch (e) {') && block.includes('throw e;') &&
      ctrl.includes('this._statusPending = { word, gen, seq };') &&
      ctrl.includes('if (p.seq <= this._statusNotedSeq || this._gen.stale(p.gen)) {') &&
      ctrl.includes('this._statusPending = null;\n    this._vpnWord = word;');
  })());
check('A-L3 counter lane validates both stats answers + same interface + monotonic',
  ctrl.includes('if (!lanternAdapterStatsUsable(statsBefore)) {') &&
  ctrl.includes('if (!lanternAdapterStatsUsable(statsAfter) ||') &&
  ctrl.includes('statsAfter.downBytes < statsBefore.downBytes') &&
  ctrl.includes('statsAfter.upBytes < statsBefore.upBytes') &&
  !ctrl.includes('(statsAfter.downBytes || 0) - (statsBefore.downBytes || 0)'));

/* --- systemExitIps: genuine probed/dedicated stamps (real code) --- */
(async () => {
  const sStart = ctrl.indexOf('async function systemExitIps');
  const sEnd = ctrl.indexOf('const LANTERN_CONNECT_BUDGET_MS', sStart);
  const calls = [];
  let answers = {};
  const sandbox = {
    console,
    EXIT_IP_TRACE_URL: 'https://www.cloudflare.com/cdn-cgi/trace',
    EXIT_IP_FALLBACK_URL: 'https://api.ipify.org',
    sleep: (ms) => new Promise(r => setTimeout(r, ms)),
    apiPost: async (url, body) => {
      calls.push(body.url);
      const a = answers[body.url];
      if (a === 'reject') throw new Error('bridge route error');
      if (a === 'hang') return new Promise(r => setTimeout(() => r({ ok: true, text: E6 }), 60));
      return a || null;
    },
  };
  vm.createContext(sandbox);
  const nEnd = ctrl.indexOf('function lanternProofVerdict', vStart);
  vm.runInContext(ctrl.slice(vStart, nEnd), sandbox, { filename: 'normalizeExitIp.js' });
  vm.runInContext(ctrl.slice(sStart, sEnd), sandbox, { filename: 'systemExitIps.js' });
  const systemExitIps = sandbox.systemExitIps;
  const TRACE = 'https://www.cloudflare.com/cdn-cgi/trace';
  const IPIFY = 'https://api.ipify.org';
  const API6 = 'https://api6.ipify.org';

  calls.length = 0;
  answers = { [TRACE]: { ok: false }, [IPIFY]: { ok: true, text: B4 + '\n' },
    [API6]: { ok: false } };
  const direct = await systemExitIps(10000);
  check('direct v4-only: api6 settled-failed -> probed=[4,6], dedicated=[4]',
    calls.includes(API6) && direct[4] === B4 && !direct[6] &&
    JSON.stringify(direct.probed) === '[4,6]' &&
    JSON.stringify(direct.dedicated) === '[4]', JSON.stringify(direct));
  answers = { [TRACE]: { ok: false }, [IPIFY]: { ok: true, text: E4 + '\n' },
    [API6]: { ok: true, text: E6 + '\n' } };
  const exit = await systemExitIps(10000);
  check('tunnel dual-stack exit: dedicated=[4,6]; verdict passes mode B end-to-end',
    exit[4] === E4 && exit[6] === E6 &&
    JSON.stringify(exit.dedicated) === '[4,6]' &&
    verdict({ fetchOk: true, baselineIps: direct, exitIps: exit }).ok === true);
  answers = { [TRACE]: { ok: false }, [IPIFY]: { ok: false }, [API6]: { ok: false } };
  const none = await systemExitIps(10000);
  check('all vendors settled-failed direct: probed=[4,6], dedicated=[] (mode A probed lane)',
    !none[4] && !none[6] && JSON.stringify(none.probed) === '[4,6]' &&
    JSON.stringify(none.dedicated) === '[]' &&
    verdict({ fetchOk: true, baselineIps: none, exitIps: exit }).ok === true);
  answers = { [TRACE]: { ok: true, text: 'ip=' + E6 + '\n' },
    [IPIFY]: { ok: true, text: E4 + '\n' }, [API6]: { ok: false } };
  const traceOnly6 = await systemExitIps(10000);
  check('NEG exit v6 trace-only, api6 settled-failed: dedicated=[4], probed pass denied',
    traceOnly6[6] === E6 && JSON.stringify(traceOnly6.dedicated) === '[4]' &&
    verdict({ fetchOk: true, baselineIps: direct, exitIps: traceOnly6 }).ok === false);
  answers = { [TRACE]: { ok: false }, [IPIFY]: { ok: true, text: B4 + '\n' },
    [API6]: 'hang' };
  const timedOut = await systemExitIps(10);
  check('NEG api6 exceeds bound (slow direct v6): NOT probed, no v6 baseline',
    timedOut[4] === B4 && !timedOut[6] &&
    JSON.stringify(timedOut.probed) === '[4]', JSON.stringify(timedOut));
  answers = { [TRACE]: { ok: false }, [IPIFY]: { ok: true, text: B4 + '\n' },
    [API6]: 'reject' };
  const routeErr = await systemExitIps(10000);
  check('NEG api6 host-route error: NOT probed',
    JSON.stringify(routeErr.probed) === '[4]', JSON.stringify(routeErr));
  answers = { [TRACE]: { ok: false }, [IPIFY]: { ok: true, text: B4 + '\n' } };
  const nullRes = await systemExitIps(10000);
  check('NEG api6 null result: NOT probed',
    JSON.stringify(nullRes.probed) === '[4]', JSON.stringify(nullRes));

  console.log('\nbuild2065-lan: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})();
