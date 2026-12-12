'use strict';
/* BUILD 2067 fix round PB — adversarial round-11
 * ADV11-2 (Low) + sibling audit.
 *
 * ADV11-2: blockedWatcher.tick captured toggleOn before
 * the DNS probe await (up to 10 s) and the ADV10-3
 * recheck did not re-read it — turning
 * connectedButBlocked off during the probe still applied
 * the blocked verdict (failedProbes++, alert shown) until
 * the next tick. Fix: re-read the toggle after the
 * session recheck and judge the verdict on the current
 * value; an off-flip drops the verdict and the
 * cleared-verdict path resets the count and clears any
 * alert already up.
 *
 * Audit siblings (settings captured pre-await):
 * - watcher DNS settings picked the probe target
 *   pre-await: if the current chain's plain server is no
 *   longer the probed one, the verdict drops untouched
 *   (next tick re-probes); same-server change keeps it.
 *   Live SOCKS port is face-derived; a face switch moves
 *   word/session, already rechecked (ADV10-3).
 * - auto-reconnect read its toggle at schedule time:
 *   turning autoReconnect off during the delay still
 *   re-dialled. Callback now re-reads it and drops the
 *   re-dial without consuming an attempt.
 * - subscription auto-update captured the due list
 *   before sequential awaited fetches: a sub disabled or
 *   deleted mid-run is now skipped; the boot refresh
 *   re-reads its global toggle between fetches.
 *
 * Method: REAL regions extracted verbatim from app.js
 * under stub settings/probes/timers. Mutations restore
 * each stale capture and resurrect its exact shape.
 * Run: node electron/tools/build2067-pb-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const appSrc = fs.readFileSync(
  path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8')
  .replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name +
    (!cond && extra !== undefined ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
const sliceOf = (src, from, to) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('slice not found: ' + from);
  return src.slice(a, b);
};

/* ---------- blockedWatcher harness (OB shape, live settings) ---------- */
const watcherChunk = (src) =>
  src.match(/const BLOCKED_(MIN_CONNECTED_MS|WINDOW_MS|TICK_MS|DOWNLINK_EPSILON) = \d+;/g).join('\n') +
  '\n' + sliceOf(src, 'function blockedVerdict', 'function showBlockedAlert') +
  sliceOf(src, 'const blockedWatcher = {',
    '/* ---------- emergency-connect walk');

function makeWatcher(opts) {
  const o = opts || {};
  const W = { alerts: 0, clears: 0, probes: [], word: 'Connected',
    settings: { connectedButBlocked: true }, chain: ['8.8.8.8'] };
  const ctx = vm.createContext({
    console,
    trafficSession: o.session || null,
    engineState: { get: () => W.word },
    isConnectedWord: (w) =>
      String(w || '').trim().toLowerCase() === 'connected',
    settingGet: (k) => W.settings[k],
    selectedProfileFor: () => ({ id: 'x1', engine: 'v2ray', downBytes: 0 }),
    v2raySessionProfile: () => ({ id: 'x1', engine: 'v2ray', downBytes: 0 }),
    v2rayLiveSocksPort: () => 10808,
    EP: { resolveDnsServers: () => W.chain },
    apiPost: (url, body) => {
      const hold = deferred();
      W.probes.push({ url, body, hold });
      return hold.promise;
    },
    showBlockedAlert: () => { W.alerts++; },
    clearBlockedAlert: () => { W.clears++; },
    setInterval, clearInterval,
  });
  vm.runInContext((o.chunk || watcherChunk(appSrc)) +
    '\nthis.__watcher = blockedWatcher;', ctx);
  W.ctx = ctx;
  W.w = ctx.__watcher;
  W.start = () => {
    W.word = 'Connected';
    W.w.sync();
    W.w.since = Date.now() - 61000;
    W.w.samples = [{ t: W.w.since, down: 0 }];
  };
  return W;
}
const SESSION_A = () => ({ engine: 'v2ray', profileId: 'a', down: 0 });

/* ---------- auto-reconnect harness ---------- */
function makeReconnect(src) {
  const R = { dials: 0, notes: [], word: 'Failed',
    settings: { autoReconnect: true, reconnectAttempts: 3,
      reconnectDelaySec: 0.05, notifications: false } };
  const region = sliceOf(src, 'let autoReconnectState',
    '/* BUILD 2062 (H-6): Lantern session recording.');
  const ctx = vm.createContext({
    console, setTimeout, clearTimeout,
    settingGet: (k) => R.settings[k],
    isConnectedWord: (w) =>
      String(w || '').trim().toLowerCase() === 'connected',
    engineState: { get: () => R.word },
    ENGINE_LABEL: { v2ray: 'V2Ray' },
    mozillaSigningOut: false,
    toggleConnect: async () => { R.dials++; },
    showSvcNote: (t) => { R.notes.push(t); },
  });
  vm.runInContext(region +
    '\nthis.__api = { autoReconnectOnWord,' +
    ' state: () => autoReconnectState,' +
    ' wasLive: autoReconnectWasLive };', ctx);
  R.api = ctx.__api;
  R.arm = () => { // reached Connected once, then Failed
    R.api.autoReconnectOnWord('v2ray', 'Connected');
    R.word = 'Failed';
    R.api.autoReconnectOnWord('v2ray', 'Failed');
  };
  return R;
}

/* ---------- subscription scheduler harness ---------- */
function makeSubs(src) {
  const S = { fetched: [], holds: [], settings: { subscriptionAutoUpdate: true } };
  const rec = (id) => ({ id, name: id, autoUpdate: true,
    lastFetchedAt: 0, updatedAt: 0 });
  S.store = { subscriptions: [rec('a'), rec('b'), rec('c')] };
  const region =
    sliceOf(src, 'async function refreshSubscriptionsOnBoot()',
      '/* BUILD 2063 (F-4): per-subscription periodic auto-update.') +
    'let subAutoRunning = false;\nlet v2raySubsUpdating = false;\n' +
    sliceOf(src, 'async function autoUpdateOneSubscription',
      'function startSubAutoUpdateScheduler');
  const ctx = vm.createContext({
    console,
    window: { EmberV2raySubs: {
      subAutoDue: (r) => r.autoUpdate === true,
      subAutoNextAfter: () => Date.now() + 3600000,
      findSubscription: () => null,
    } },
    store: S.store,
    settingGet: (k) => S.settings[k],
    normalizeSubscription: (s) => s,
    subscriptionUrl: async (r) => 'https://example.invalid/' + r.id,
    importSubscription: async (url, r) => {
      S.fetched.push(r.id);
      const hold = deferred();
      S.holds.push(hold);
      await hold.promise;
      return [];
    },
    syncOneSubToStore: async () => {},
    persistSubscriptions: async () => {},
    showSvcNote: () => {},
    currentScreen: 'home',
    paintV2raySubs: async () => {},
    renderServersPage: () => {},
  });
  vm.runInContext(region +
    '\nthis.__api = { subAutoTick, refreshSubscriptionsOnBoot };', ctx);
  S.api = ctx.__api;
  return S;
}

(async () => {
  /* PB-0 source locks */
  ok(appSrc.includes("const toggleOnNow = settingGet('connectedButBlocked') !== false;") &&
     appSrc.includes('blockedVerdict({ toggleOn: toggleOnNow,'),
    'PB-0a watcher verdict judged on post-await toggle re-read');
  ok(appSrc.includes("if (!settingGet('autoReconnect')) return;"),
    'PB-0b auto-reconnect callback re-reads its toggle');
  ok(appSrc.includes('rec.autoUpdate !== true') &&
     appSrc.includes("if (settingGet('subscriptionAutoUpdate') !== true) break;"),
    'PB-0c subscription schedulers recheck disarm flags between fetches');

  /* PB-1 ADV11-2 exact: probe held, toggle off during it,
   * probe lands failed — no alert, no count. */
  {
    const W = makeWatcher({ session: SESSION_A() });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    ok(W.probes.length === 1, 'PB-1a probe issued and held');
    W.settings.connectedButBlocked = false;
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 0 && W.w.failedProbes === 0,
      'PB-1 (ADV11-2) toggle off during probe: verdict dropped, no alert/count',
      'alerts=' + W.alerts + ' failed=' + W.w.failedProbes);
    W.w.stop();
  }

  /* PB-2 toggle off during probe with alert already up
   * and a dismissal armed: alert clears immediately,
   * count resets, dismissal re-arms. */
  {
    const W = makeWatcher({ session: SESSION_A() });
    W.start();
    const t1 = W.w.tick();
    await sleep(20);
    W.probes[0].hold.resolve({ ok: false });
    await t1;
    W.w.dismissed = true;
    const clearsBefore = W.clears;
    const t2 = W.w.tick();
    await sleep(20);
    W.settings.connectedButBlocked = false;
    W.probes[1].hold.resolve({ ok: false });
    await t2;
    ok(W.alerts === 1 && W.w.failedProbes === 0 &&
       W.w.dismissed === false && W.clears > clearsBefore,
      'PB-2 toggle off during probe clears standing alert, resets count/dismissal');
    W.w.stop();
  }

  /* PB-3 genuine NEGs: toggle stays on, blocked alerts;
   * off-then-on during the probe judges the current
   * (on) value and alerts. */
  {
    const W = makeWatcher({ session: SESSION_A() });
    W.start();
    const t1 = W.w.tick();
    await sleep(20);
    W.probes[0].hold.resolve({ ok: false });
    await t1;
    ok(W.alerts === 1 && W.w.failedProbes === 1,
      'PB-3 (ADV11-2 NEG) toggle on throughout: genuine blocked still alerts');
    const t2 = W.w.tick();
    await sleep(20);
    W.settings.connectedButBlocked = false;
    W.settings.connectedButBlocked = true;
    W.probes[1].hold.resolve({ ok: false });
    await t2;
    ok(W.alerts === 2 && W.w.failedProbes === 2,
      'PB-3b off-then-on during probe: current on value judged, alerts');
    W.w.stop();
  }

  /* PB-4 adopted session: first failed probe counted,
   * toggle off during second — no alert, count reset
   * (two-fail gate never reached on a stale toggle). */
  {
    const W = makeWatcher({ session: null });
    W.start();
    const t1 = W.w.tick();
    await sleep(20);
    W.probes[0].hold.resolve({ ok: false });
    await t1;
    const t2 = W.w.tick();
    await sleep(20);
    W.settings.connectedButBlocked = false;
    W.probes[1].hold.resolve({ ok: false });
    await t2;
    ok(W.alerts === 0 && W.w.failedProbes === 0,
      'PB-4 adopted session toggle off during second probe: no alert, count reset');
    W.w.stop();
  }

  /* PB-5 DNS-target sibling: chain's plain server changes
   * during the probe — verdict drops untouched (count
   * and dismissal preserved); next tick re-probes the
   * new target and alerts genuinely. Same-server change
   * keeps the verdict. */
  {
    const W = makeWatcher({ session: SESSION_A() });
    W.start();
    W.w.failedProbes = 1;
    W.w.dismissed = true;
    const t1 = W.w.tick();
    await sleep(20);
    ok(W.probes[0].body.dnsServer === '8.8.8.8', 'PB-5a probe targeted captured server');
    W.chain = ['1.1.1.1'];
    W.probes[0].hold.resolve({ ok: false });
    await t1;
    ok(W.alerts === 0 && W.w.failedProbes === 1 && W.w.dismissed === true,
      'PB-5 DNS target changed during probe: verdict dropped untouched');
    W.w.dismissed = false;
    const t2 = W.w.tick();
    await sleep(20);
    ok(W.probes[1].body.dnsServer === '1.1.1.1', 'PB-5b next tick probes new target');
    W.probes[1].hold.resolve({ ok: false });
    await t2;
    ok(W.alerts === 1 && W.w.failedProbes === 2,
      'PB-5c genuine blocked on new target still alerts');
    const t3 = W.w.tick();
    await sleep(20);
    W.chain = ['https://1.1.1.1/dns-query', '1.1.1.1']; // same plain pick
    W.probes[2].hold.resolve({ ok: false });
    await t3;
    ok(W.alerts === 2 && W.w.failedProbes === 3,
      'PB-5d same-server chain change keeps the verdict');
    W.w.stop();
  }

  /* PB-6 MUTATION watcher: verdict back on the captured
   * toggle resurrects ADV11-2. */
  {
    const mutated = watcherChunk(appSrc).replace(
      'blockedVerdict({ toggleOn: toggleOnNow,',
      'blockedVerdict({ toggleOn,');
    ok(mutated !== watcherChunk(appSrc), 'PB-6a harness: captured-toggle mutation applied');
    const W = makeWatcher({ session: SESSION_A(), chunk: mutated });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    W.settings.connectedButBlocked = false;
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 1 && W.w.failedProbes === 1,
      'PB-6 (ADV11-2 MUTATION) captured toggle judged: alert shows after off-flip — PB-1 bites');
    W.w.stop();
  }

  /* PB-7 MUTATION DNS sibling: drop clause removed —
   * verdict lands on the abandoned target. */
  {
    const mutated = watcherChunk(appSrc).replace(
      'if (dnsServerNow !== probedDnsServer) return;',
      'if (false) return;');
    ok(mutated !== watcherChunk(appSrc), 'PB-7a harness: DNS-drop mutation applied');
    const W = makeWatcher({ session: SESSION_A(), chunk: mutated });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    W.chain = ['1.1.1.1'];
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 1 && W.w.failedProbes === 1,
      'PB-7 (MUTATION) DNS drop removed: stale-target verdict alerts — PB-5 bites');
    W.w.stop();
  }

  /* PB-8 auto-reconnect sibling exact: toggle off during
   * the delay — no re-dial, no attempt consumed. */
  {
    const R = makeReconnect(appSrc);
    R.arm();
    ok(R.api.state().timer !== null, 'PB-8a re-dial scheduled');
    R.settings.autoReconnect = false;
    await sleep(150);
    ok(R.dials === 0 && R.api.state().attempts === 0,
      'PB-8 autoReconnect off during delay: no re-dial, attempt unconsumed',
      'dials=' + R.dials + ' attempts=' + R.api.state().attempts);
  }

  /* PB-9 auto-reconnect NEG: toggle stays on — re-dial
   * fires and consumes the attempt. */
  {
    const R = makeReconnect(appSrc);
    R.arm();
    await sleep(150);
    ok(R.dials === 1 && R.api.state().attempts === 1,
      'PB-9 (NEG) autoReconnect on throughout: re-dial fires');
  }

  /* PB-10 MUTATION auto-reconnect: callback re-read
   * removed — off-flip still re-dials. */
  {
    const mutated = appSrc.replace(
      "    if (!settingGet('autoReconnect')) return;\n", '');
    ok(mutated !== appSrc, 'PB-10a harness: callback re-read mutation applied');
    const R = makeReconnect(mutated);
    R.arm();
    R.settings.autoReconnect = false;
    await sleep(150);
    ok(R.dials === 1,
      'PB-10 (MUTATION) callback re-read removed: re-dial after off-flip — PB-8 bites');
  }

  /* PB-11 sub scheduler sibling: sub b disabled and sub c
   * deleted while a's fetch is held — only a is fetched. */
  {
    const S = makeSubs(appSrc);
    const run = S.api.subAutoTick();
    await sleep(20);
    ok(S.fetched.join() === 'a', 'PB-11a first due sub fetching, held');
    S.store.subscriptions[1].autoUpdate = false;
    S.store.subscriptions.splice(2, 1);
    S.holds[0].resolve();
    await run;
    ok(S.fetched.join() === 'a',
      'PB-11 disabled/deleted subs skipped on stale due list',
      'fetched=' + S.fetched.join());
  }

  /* PB-12 sub scheduler NEG: all stay enabled — all due
   * subs fetched sequentially. */
  {
    const S = makeSubs(appSrc);
    const run = S.api.subAutoTick();
    for (let i = 0; i < 3; i++) {
      await sleep(20);
      S.holds[i].resolve();
    }
    await run;
    ok(S.fetched.join() === 'a,b,c',
      'PB-12 (NEG) enabled due subs all fetched');
  }

  /* PB-13 boot refresh sibling: global toggle off during
   * first fetch — remaining subs not fetched. */
  {
    const S = makeSubs(appSrc);
    const run = S.api.refreshSubscriptionsOnBoot();
    await sleep(20);
    ok(S.fetched.join() === 'a', 'PB-13a boot refresh first fetch held');
    S.settings.subscriptionAutoUpdate = false;
    S.holds[0].resolve();
    await run;
    ok(S.fetched.join() === 'a',
      'PB-13 boot toggle off mid-loop stops remaining refresh');
  }

  /* PB-14 MUTATIONS schedulers: rechecks removed —
   * disabled sub fetched / boot loop runs on. */
  {
    const mutated = appSrc.replace(
      /      if \(rec\.autoUpdate !== true \|\|\n.*continue;\n/, '');
    ok(mutated !== appSrc, 'PB-14a harness: sub recheck mutation applied');
    const S = makeSubs(mutated);
    const run = S.api.subAutoTick();
    await sleep(20);
    S.store.subscriptions[1].autoUpdate = false;
    S.store.subscriptions.splice(2, 1);
    S.holds[0].resolve();
    await sleep(20);
    if (S.holds[1]) S.holds[1].resolve();
    await sleep(20);
    if (S.holds[2]) S.holds[2].resolve();
    await run;
    ok(S.fetched.includes('b'),
      'PB-14 (MUTATION) sub recheck removed: disabled sub fetched — PB-11 bites');
  }
  {
    const mutated = appSrc.replace(
      "    if (settingGet('subscriptionAutoUpdate') !== true) break;\n", '');
    ok(mutated !== appSrc, 'PB-14b harness: boot recheck mutation applied');
    const S = makeSubs(mutated);
    const run = S.api.refreshSubscriptionsOnBoot();
    await sleep(20);
    S.settings.subscriptionAutoUpdate = false;
    S.holds[0].resolve();
    await sleep(20);
    if (S.holds[1]) S.holds[1].resolve();
    await sleep(20);
    if (S.holds[2]) S.holds[2].resolve();
    await run;
    ok(S.fetched.length > 1,
      'PB-14c (MUTATION) boot recheck removed: refresh runs on after off-flip — PB-13 bites');
  }

  console.log('\n' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
