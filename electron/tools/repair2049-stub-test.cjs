'use strict';
/* BUILD 2049 — Item 1 (Mozilla bootstrap driving) stub locks
 * (delta2049-mozilla.md). The REAL renderer/controllers.js is
 * loaded under a window stub; the Mozilla core is a scripted
 * httpLocal fake and the V2Ray donor is a fake controller
 * swapped into the controllers map. (BUILD 2059: the Psiphon
 * donor died with the engine cut — the donor set is now
 * off/v2ray/relay only.)
 *
 * The shape under lock (the Android MozillaBootstrapHandoff,
 * adopted): prepareIfNeeded({force}) — the ≥5-minute freshness
 * gate; the shell starts the chosen donor itself, waits ≤60 s
 * for reported-up AND TCP-accept, POSTs /api/bootstrap/prepare
 * {socks} (a BARE prepare is never sent), and stops the donor
 * in finally; generation-cancel with the self-cascade
 * exemption; relay via /api/bootstrap/relay + {relay:true}.
 * Exit code is the gate: 0 = all green.
 * BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * suite drives the REAL HTTP API server (shared
 * http-stub-host.cjs); svc verbs ride hostCall unchanged and
 * the scripted core is the mozillaDashboard dep. */
const fs = require('fs');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const nowSec = () => Math.floor(Date.now() / 1000);

const S = {
  order: [],            // cross-surface ordering log
  prepareBodies: [],    // every /api/bootstrap/prepare body ever sent
  relayBodies: [],
  passExp: 0,
  relayMissing: false,
  donorUp: true,        // TCP-accept half of the donor proof
};
const donor = {
  engine: 'v2ray', running: false, starts: 0, stops: 0, startDelayMs: 30, onStart: null,
  async start() {
    this.starts++; S.order.push('donor.start');
    if (this.onStart) this.onStart();
    await sleep(this.startDelayMs);
    this.running = true;
  },
  async stop() { this.stops++; S.order.push('donor.stop'); this.running = false; },
};
async function httpLocal(method, p, body) {
  if (p === '/api/status') {
    return { status: 200, json: { state: { phase: 'off' }, pass_expires_at: S.passExp, bootstrap: { egress: 'socks' } }, text: '' };
  }
  if (p === '/api/bootstrap/prepare') {
    S.order.push('prepare'); S.prepareBodies.push(body);
    if (body && body.relay && S.relayMissing) {
      return { status: 400, json: { error: 'no Worker relay is saved; save the relay URL and key first' }, text: '' };
    }
    S.passExp = nowSec() + 3600;
    return { status: 200, json: { ok: true }, text: '' };
  }
  if (p === '/api/bootstrap/relay') { S.relayBodies.push(body); return { status: 200, json: { ok: true }, text: '' }; }
  return { status: 200, json: {}, text: '' };
}
function resetDonor() {
  donor.running = false; donor.starts = 0; donor.stops = 0; donor.startDelayMs = 30; donor.onStart = null;
  S.order = []; S.donorUp = true;
}

/* BUILD 2049 WS-C (review B-1): the svc stub now MODELS the
 * Mozilla core proc (stopped until proc.start) — prepareIfNeeded
 * ensures the core at entry, and the harness must let that
 * ensure actually run (the old blanket {ok:true} answered a
 * proc.state with no `running`, which would have made the
 * ensure's waitProcRunning burn its full 15 s). The locks
 * below are unchanged; the fake is faithful. */
const coreProc = { running: false };
async function svcStub(method, params) {
  if (params && params.name === 'mozilla') {
    if (method === 'proc.state') return { running: coreProc.running };
    if (method === 'proc.start') { coreProc.running = true; return { ok: true }; }
    if (method === 'proc.stop') { coreProc.running = false; return { ok: true }; }
  }
  return { ok: true };
}
global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { mozillaBootstrap: 'v2ray' },
};
let host = null;
async function startHost() {
  host = await startStubHost({
    hostCall: svcStub,
    meta: async () => ({ userData: 'C:\\ud' }),
    tcpPing: async () => ({ ok: S.donorUp, ms: 1 }),
    speedTest: async () => ({ ok: true, bytes: 1000, ms: 1 }),
    fetchText: async () => ({ ok: true, text: 'x' }),
    mozillaDashboard: async (opts) => httpLocal(opts.method, opts.path, opts.body),
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10821' }),
  });
}
let EC = null, moz = null;

(async () => {
  await startHost();
/* BUILD 2060: the adapter needs window.MozillaArmanController —
 * load the arman module first (the sandboxed load the contract
 * suite uses), before controllers.js is eval'd. */
{ const armanMod = { exports: {} };
  new Function('module', 'exports', 'window', fs.readFileSync(path.join(rendererDir, 'mozilla-arman-controller.js'), 'utf8'))(armanMod, armanMod.exports, global.window);
  global.window.MozillaArmanController = armanMod.exports.MozillaArmanController; }
  eval(fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n'));
  EC = global.window.EmberControllers;
  EC.controllers.v2ray = donor; // the fake donor controller (the real Xray face is shadowed for this suite, as psiphon was before the cut)
  moz = EC.controllers.mozilla;
  moz.donorPollMs = 40;
  /* BUILD 2059: the v2ray donor starts through the production
   * donorStartHook seam (app.js hands it through; _startDonor
   * throws 'no donor start hook' without one). The hook starts
   * the fake donor controller and returns it as the active face
   * — the same shape the shipped hook returns. */
  moz.donorStartHook = async (d) => { const c = EC.controllers[d]; await c.start(); return c; };

  ok(!!EC && !!moz && typeof moz.prepareIfNeeded === 'function', 'harness: controllers load; prepareIfNeeded exists');

  /* ---------- ordering lock: donor start → prepare {socks} → donor stop ---------- */
  resetDonor(); S.passExp = nowSec() - 10; // stale pass
  const v1 = await moz.prepareIfNeeded();
  ok(v1.verdict === 'proceed' && JSON.stringify(S.order) === JSON.stringify(['donor.start', 'prepare', 'donor.stop']),
    'ordering: the shell starts the donor, prepares through it, then stops it', JSON.stringify(S.order) + ' verdict=' + v1.verdict);
  ok(S.prepareBodies.length === 1 && JSON.stringify(S.prepareBodies[0]) === JSON.stringify({ socks: '127.0.0.1:10808' }),
    'ordering: the prepare body is the V2Ray donor SOCKS {socks:127.0.0.1:10808} (the Windows engine\'s own ENGINE_CFG port)', JSON.stringify(S.prepareBodies));

  /* ---------- arm-persistence: a fresh pass skips the handoff entirely ---------- */
  const startsBefore = donor.starts, prepsBefore = S.prepareBodies.length;
  const v2 = await moz.prepareIfNeeded();
  ok(v2.verdict === 'proceed' && donor.starts === startsBefore && S.prepareBodies.length === prepsBefore,
    'arm-persistence: with the pass fresh (≥5 min), no donor start and no prepare — the core stays armed');

  /* ---------- 5-minute boundary (the shared predicate) ---------- */
  const nowMs = Date.now();
  ok(EC.mozillaPassFreshEnough(nowSec() + 299, nowMs) === false &&
     EC.mozillaPassFreshEnough(nowSec() + 301, nowMs) === true &&
     EC.mozillaPassFreshEnough(0, nowMs) === false,
    'boundary: +299 s is NOT fresh enough, +301 s is, no pass is not (margin = 300 s)');
  resetDonor(); S.passExp = nowSec() + 299;
  const v3 = await moz.prepareIfNeeded();
  ok(v3.verdict === 'proceed' && donor.starts === 1,
    'boundary: a pass inside the 5-minute margin still runs the handoff');

  /* ---------- donor timeout: failed verdict, donor stop attempted, no prepare ---------- */
  resetDonor(); S.passExp = nowSec() - 10; S.donorUp = false; moz.donorWaitMs = 700;
  const prepsT = S.prepareBodies.length;
  /* BUILD 2060: the inner controller collapses every prepare
   * failure to the plain sentence 'Bootstrap via <donor>
   * failed.' (its Build 2074 catch) — the timeout is proven
   * by the ELAPSED time, not by the words: the 700 ms bound
   * must be honoured (not the 60 s default), so the call
   * returns in well under 5 s. The elapsed bound is also
   * the lock that the donorWaitMs seam is read live (the
   * adapter's getter), not snapshotted at inner-build. */
  const t4 = Date.now();
  const v4 = await moz.prepareIfNeeded();
  const elapsed4 = Date.now() - t4;
  ok(v4.verdict === 'failed' && /Bootstrap via v2ray failed/.test(v4.message || '') && donor.stops >= 1 &&
     S.prepareBodies.length === prepsT && elapsed4 < 5000 && elapsed4 >= 600,
    'donor timeout: failed verdict, donor stopped, prepare never sent — and the 700 ms bound was honoured (elapsed ' + elapsed4 + ' ms, not the 60 s default)',
    JSON.stringify(v4) + ' elapsed=' + elapsed4);
  moz.donorWaitMs = 0;

  /* ---------- stop-during-prepare: cancelled verdict + donor stopped ---------- */
  resetDonor(); S.passExp = nowSec() - 10; donor.startDelayMs = 1500; moz.donorWaitMs = 6000;
  const p5 = moz.prepareIfNeeded();
  await sleep(120);
  moz.cancelPrepare();
  const v5 = await p5;
  ok(v5.verdict === 'cancelled' && donor.stops >= 1,
    'stop-during-prepare: cancelPrepare lands a cancelled verdict and the donor is stopped', JSON.stringify(v5));
  moz.donorWaitMs = 0;

  /* ---------- self-cascade survival: the donor's own cascade must not kill its prepare ---------- */
  resetDonor(); S.passExp = nowSec() - 10;
  donor.onStart = () => moz.cancelPrepareFromCascade('v2ray');
  const v6 = await moz.prepareIfNeeded();
  ok(v6.verdict === 'proceed' && S.order.includes('prepare'),
    'self-cascade: cancelPrepareFromCascade(donor itself) during its start does NOT cancel the prepare', JSON.stringify(v6));
  resetDonor(); S.passExp = nowSec() - 10; donor.startDelayMs = 1500; moz.donorWaitMs = 6000;
  const p6 = moz.prepareIfNeeded();
  await sleep(120);
  moz.cancelPrepareFromCascade('lantern'); // a DIFFERENT engine's cascade
  const v6b = await p6;
  ok(v6b.verdict === 'cancelled', 'cascade: a stop cascade from another engine DOES cancel the prepare', JSON.stringify(v6b));
  moz.donorWaitMs = 0;

  /* ---------- relay: precondition surfaces; saveRelay posts {url,key}; prepare is {relay:true} ---------- */
  global.window.__emberSettings = { mozillaBootstrap: 'relay' };
  S.relayMissing = true; S.passExp = nowSec() - 10;
  const v7 = await moz.prepareIfNeeded();
  ok(v7.verdict === 'failed' && /no Worker relay is saved/.test(v7.message || ''),
    'relay precondition: the core 400 surfaces with its own sentence (not collapsed)', JSON.stringify(v7));
  await moz.saveRelay('https://relay.example.workers.dev', 'RELAYKEY');
  ok(S.relayBodies.length === 1 && S.relayBodies[0].url === 'https://relay.example.workers.dev' && S.relayBodies[0].key === 'RELAYKEY',
    'relay: saveRelay posts {url, key} to /api/bootstrap/relay', JSON.stringify(S.relayBodies));
  S.relayMissing = false;
  const v7b = await moz.prepareIfNeeded({ force: true });
  const lastPrep = S.prepareBodies[S.prepareBodies.length - 1];
  ok(v7b.verdict === 'proceed' && JSON.stringify(lastPrep) === JSON.stringify({ relay: true }),
    'relay: the relay prepare body is exactly {relay:true}', JSON.stringify(lastPrep));

  /* ---------- donor SOCKS derivation (live values) ---------- */
  global.window.__emberSettings = { mozillaBootstrap: 'v2ray', socksPort: 10899 };
  ok(moz.donorSocksAddress('v2ray') === '127.0.0.1:10899' &&
     moz.donorSocksAddress('lantern') === null && moz.donorSocksAddress('bogus') === null &&
     moz.donorSocksAddress('relay') === null && moz.donorSocksAddress('off') === null,
    'derivation: V2Ray = the LIVE socksPort setting; lantern/relay/off/unknown have no SOCKS');

  /* ---------- donor 'off': no handoff at all ---------- */
  global.window.__emberSettings = { mozillaBootstrap: 'off' };
  resetDonor(); S.passExp = 0;
  const v8 = await moz.prepareIfNeeded();
  ok(v8.verdict === 'proceed' && donor.starts === 0, "off: prepareIfNeeded proceeds immediately, donor untouched");

  /* ---------- the negative lock over EVERY scenario above ---------- */
  ok(S.prepareBodies.length >= 3 && S.prepareBodies.every(b => b && (typeof b.socks === 'string' || b.relay === true)),
    'negative lock: no bare {} prepare was EVER sent (every body carries {socks} or {relay:true})',
    JSON.stringify(S.prepareBodies));

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
