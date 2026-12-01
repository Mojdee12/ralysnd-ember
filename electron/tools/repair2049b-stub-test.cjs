'use strict';
/* BUILD 2049 — Item 2 (WARP shell trigger) stub locks T9–T14
 * (delta2049-warp.md §5). The REAL renderer/controllers.js is
 * loaded under a window stub; the service is a scripted fake.
 *
 * The design under lock (D3/D5/D6 + the WS-A provenance enum):
 * WarpProfileEngine.connect goes through the service on EVERY
 * connect (the electron-store warpProfile is a display cache
 * only); a TAGGED proof failure (err.proofFailed from
 * directFetchProof) with identitySource NOT minted in this
 * connect — "verified" AND "probed" (a probe confirms
 * enablement, not the data plane) — earns exactly ONE
 * warp.register {replace:true} and ONE full re-proof; "minted"
 * and "reminted" never re-fire; user WireGuard profiles never
 * touch warp.register at all.
 * Exit code is the gate: 0 = all green. */
const fs = require('fs');
const path = require('path');

const rendererDir = path.join(__dirname, '..', 'renderer');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const P1 = { privateKey: 'PK-ONE', addressV4: '172.16.0.2', addressV6: 'fd01::2', peerPublicKey: 'PP', endpoint: '162.159.192.1:2408' };
const P2 = { privateKey: 'PK-TWO', addressV4: '172.16.0.3', addressV6: 'fd01::3', peerPublicKey: 'PP', endpoint: '162.159.192.1:2408' };

const S = {
  calls: [],            // [method, params]
  storeData: {},
  source: 'verified',   // identitySource the next register reports
  replaced: false,      // a {replace:true} register has happened
  wgStartError: null,   // when set, wg.start throws it
  fetchFails: false,    // directFetchProof's fetch outcome
  fetchFailAfterReplace: false, // keep failing even after replace
};
function svcCalls(m) { return S.calls.filter(c => c[0] === m); }
async function svcImpl(method, params) {
  S.calls.push([method, params]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'warp.register': {
      const prof = params && params.replace ? P2 : P1;
      if (params && params.replace) { S.replaced = true; return { ...prof, identitySource: 'reminted' }; }
      return { ...prof, identitySource: S.source };
    }
    case 'warp.profile': return { ...(S.replaced ? P2 : P1) };
    case 'wg.probe':
      /* BUILD 2053 (W1): the connect now earns its dial order
       * with a real handshake probe first. This fixture's probe
       * verifies NOBODY (empty winners) — the dial order is then
       * [registered, …known] with the dead engage:2408 filtered
       * out (it did not answer), i.e. 4 tunnel attempts per
       * identity below. */
      return { ok: true, results: [] };
    case 'wg.start':
      if (S.wgStartError) throw new Error(S.wgStartError);
      return { ok: true };
    case 'wg.state': return { running: true, state: 'running' };
    case 'wg.stop': return { ok: true };
    default: return { ok: true };
  }
}
function reset() {
  S.calls = []; S.storeData = {}; S.source = 'verified'; S.replaced = false;
  S.wgStartError = null; S.fetchFails = false; S.fetchFailAfterReplace = false;
}

global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: {},
  ember: {
    call: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    store: { get: async k => (k in S.storeData ? S.storeData[k] : null), set: async (k, v) => { S.storeData[k] = v; } },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    fetchText: async () => {
      const fail = S.fetchFails && (!S.replaced || S.fetchFailAfterReplace);
      return fail ? { ok: false, error: 'HTTP 503 via tunnel' } : { ok: true, text: 'x' };
    },
    onEvent: () => {},
  },
};
eval(fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n'));
const EC = global.window.EmberControllers;
const word = e => EC.engineState.get(e);

function newWarp() {
  const w = new EC.controllers.warp.constructor();
  // D-9b proof-retry window kept short in the fixture; the
  // retry itself is exercised (fetch fails across attempts).
  w.wg.proofRetryMs = 400; w.wg.proofRetryPauseMs = 40;
  return w;
}

(async () => {
  ok(!!EC && EC.controllers && EC.controllers.warp, 'harness: controllers load under the stub');

  /* ---------- T9: verified identity, proof fails → ONE replace → re-proof passes ---------- */
  reset(); S.source = 'verified'; S.fetchFails = true;
  const w9 = newWarp();
  await w9.connect();
  const regs9 = svcCalls('warp.register');
  ok(regs9.length === 2 && JSON.stringify(regs9[0][1]) === JSON.stringify({ force: false }) &&
     JSON.stringify(regs9[1][1]) === JSON.stringify({ force: false, replace: true }),
    'T9: exactly one initial register {force:false} + exactly one {replace:true}', JSON.stringify(regs9.map(r => r[1])));
  const starts9 = svcCalls('wg.start');
  /* BUILD 2052 RE-PIN (W3): a connect now rotates across the
   * endpoint candidates per identity before the proof failure
   * surfaces — wg.start attempts per identity are the candidate
   * count, not 1. The 2049 invariants are unchanged and still
   * asserted: exactly ONE replace (register counts above), the
   * re-proof runs the REPLACED identity, no loop.
   * BUILD 2053 RE-PIN (W1): the candidate set is the probe-
   * earned dial order. This fixture's probe verifies nobody,
   * so the order is [registered, …known] minus the unanswering
   * engage:2408 = 4 attempts per identity (was 5). */
  ok(starts9.length === 5 && starts9.slice(0, 4).every(s => /PrivateKey = PK-ONE/.test(s[1].confText)) &&
     /PrivateKey = PK-TWO/.test(starts9[4][1].confText),
    'T9: rotation burns the dial-order candidates on PK-ONE, then the re-proof runs the REPLACED identity (BUILD 2053)', JSON.stringify(starts9.map(s => (s[1].confText.match(/PrivateKey = (\S+)/) || [])[1])));
  ok(word('warp') === 'Connected' && S.storeData.warpProfile && S.storeData.warpProfile.privateKey === 'PK-TWO',
    'T9: Connected on the re-proof; the display cache was overwritten with the new identity',
    word('warp') + ' / ' + JSON.stringify(S.storeData.warpProfile && S.storeData.warpProfile.privateKey));
  await w9.disconnect();

  /* ---------- T10: fresh-mint proof failure → NO replace, no loop ---------- */
  reset(); S.source = 'minted'; S.fetchFails = true;
  const w10 = newWarp();
  let err10 = null;
  try { await w10.connect(); } catch (e) { err10 = e; }
  ok(!!err10 && err10.proofFailed === true && svcCalls('warp.register').length === 1 &&
     svcCalls('wg.start').length === 4 && svcCalls('wg.stop').length >= 1 && word('warp') === 'Failed',
    'T10: minted identity + proof failure = the proof error itself, one register, rotation across the dial-order endpoints, tunnel stopped, Failed (BUILD 2053)',
    (err10 && err10.message) + ' regs=' + svcCalls('warp.register').length + ' starts=' + svcCalls('wg.start').length);

  /* ---------- T10b: probed identity → the replace FIRES (WS-A enum alignment) ---------- */
  reset(); S.source = 'probed'; S.fetchFails = true;
  const w10b = newWarp();
  await w10b.connect();
  ok(svcCalls('warp.register').length === 2 && svcCalls('wg.start').length === 5 && word('warp') === 'Connected',
    'T10b: probed identity (enablement proven, data plane not) earns the single replace like verified (starts = 4 rotated + 1 re-proof, BUILD 2053)');
  await w10b.disconnect();

  /* ---------- T11: replace fires, the re-proof ALSO fails → the second error, honestly ---------- */
  reset(); S.source = 'verified'; S.fetchFails = true; S.fetchFailAfterReplace = true;
  const w11 = newWarp();
  let err11 = null;
  try { await w11.connect(); } catch (e) { err11 = e; }
  ok(!!err11 && err11.proofFailed === true && svcCalls('warp.register').length === 2 &&
     svcCalls('wg.start').length === 8 && word('warp') === 'Failed',
    'T11: second proof failure surfaces as the error — totals stay 1 replace / 4+4 rotated wg.starts, word Failed (BUILD 2053)',
    (err11 && err11.message) + ' regs=' + svcCalls('warp.register').length + ' starts=' + svcCalls('wg.start').length);

  /* ---------- T12: wg.start itself throws (not a proof failure) → no register ---------- */
  reset(); S.wgStartError = 'wg.start exploded';
  const w12 = newWarp();
  let err12 = null;
  try { await w12.connect(); } catch (e) { err12 = e; }
  ok(!!err12 && /wg\.start exploded/.test(err12.message) && err12.proofFailed !== true &&
     svcCalls('warp.register').length === 1,
    'T12: a non-proof wg.start failure propagates untouched — no replace is minted for it',
    err12 && err12.message);

  /* ---------- T13: a user WireGuard profile NEVER touches warp.register ---------- */
  reset(); S.fetchFails = true;
  const wg = new EC.controllers.wireguard.constructor('wireguard');
  wg.proofRetryMs = 300; wg.proofRetryPauseMs = 40;
  let err13 = null;
  try { await wg.start('[Interface]\nPrivateKey = USERKEY\n', 'userprof'); } catch (e) { err13 = e; }
  ok(!!err13 && svcCalls('warp.register').length === 0 && word('wireguard') === 'Failed',
    'T13: plain WgEngine proof failure — zero warp.register calls (the re-mint lives in WarpProfileEngine only)');

  /* ---------- T14: a stale cache never reaches the tunnel ---------- */
  reset();
  S.storeData.warpProfile = { privateKey: 'PK-STALE', addressV4: '172.16.0.9', peerPublicKey: 'PP', endpoint: '162.159.192.1:2408' };
  const w14 = newWarp();
  await w14.connect();
  const starts14 = svcCalls('wg.start');
  ok(starts14.length === 1 && /PrivateKey = PK-ONE/.test(starts14[0][1].confText) &&
     !/PK-STALE/.test(starts14[0][1].confText) &&
     S.storeData.warpProfile.privateKey === 'PK-ONE',
    'T14: the conf is built from the SERVICE profile, and the cache ends equal to it (stale key never dialled)');
  await w14.disconnect();

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
