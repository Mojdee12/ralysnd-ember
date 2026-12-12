'use strict';
/* BUILD 2067 fix round QB — adversarial round-12
 * ADV12-4/ADV12-5 (Low).
 *
 * ADV12-4: refreshSubscriptionsOnBoot iterated its
 * snapshot with no membership recheck — a subscription
 * deleted while an earlier boot fetch was held was
 * fetched next iteration, re-importing orphaned profiles
 * under a dead subId. Fix: the same identity
 * store.subscriptions.includes(s) recheck subAutoTick
 * carries, per iteration and again after the
 * subscriptionUrl vault await (mirrored in
 * autoUpdateOneSubscription's store-only branch).
 * Per-sub autoUpdate stays not-a-boot-opt-out by design.
 *
 * ADV12-5: blockedWatcher judged the verdict on
 * pre-probe downlink growth — traffic resuming during
 * the DNS probe (up to 10 s) still counted/alerted
 * "no traffic is passing". Fix: re-read the downlink
 * counter after the await, recompute window growth
 * against the same base sample and connectedMs, and
 * judge on current inputs; resumed traffic takes the
 * cleared-verdict path (count reset, dismissal re-arm,
 * standing alert cleared). A counter reset in the
 * window drops the verdict untouched.
 *
 * Method: REAL regions extracted verbatim from app.js
 * under stub settings/probes/timers. Mutations restore
 * each stale capture and resurrect its exact shape.
 * Run: node electron/tools/build2067-qb-stub-test.cjs */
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

/* ---------- blockedWatcher harness (PB shape) ---------- */
const watcherChunk = (src) =>
  src.match(/const BLOCKED_(MIN_CONNECTED_MS|WINDOW_MS|TICK_MS|DOWNLINK_EPSILON) = \d+;/g).join('\n') +
  '\n' + sliceOf(src, 'function blockedVerdict', 'function showBlockedAlert') +
  sliceOf(src, 'const blockedWatcher = {',
    '/* ---------- emergency-connect walk');

function makeWatcher(opts) {
  const o = opts || {};
  const W = { alerts: 0, clears: 0, probes: [], word: 'Connected',
    settings: { connectedButBlocked: true }, chain: ['8.8.8.8'],
    profile: { id: 'x1', engine: 'v2ray', downBytes: 0 } };
  const ctx = vm.createContext({
    console,
    trafficSession: o.session || null,
    engineState: { get: () => W.word },
    isConnectedWord: (w) =>
      String(w || '').trim().toLowerCase() === 'connected',
    settingGet: (k) => W.settings[k],
    selectedProfileFor: () => W.profile,
    v2raySessionProfile: () => W.profile,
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

/* ---------- subscription scheduler harness (PB shape,
 * plus held subscriptionUrl vault reads) ---------- */
function makeSubs(src, opts) {
  const o = opts || {};
  const S = { fetched: [], holds: [], urlHolds: [],
    settings: { subscriptionAutoUpdate: true } };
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
    subscriptionUrl: async (r) => {
      if (o.holdUrls) {
        const hold = deferred();
        S.urlHolds.push({ id: r.id, hold });
        await hold.promise;
      }
      return 'https://example.invalid/' + r.id;
    },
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
const drainImports = async (S, n) => {
  for (let i = 0; i < n; i++) { await sleep(20); if (S.holds[i]) S.holds[i].resolve(); }
};

(async () => {
  /* QB-0 source locks */
  ok((appSrc.match(/!\(store\.subscriptions \|\| \[\]\)\.includes\(s\)/g) || []).length === 2 &&
     appSrc.includes('if (!(store.subscriptions || []).includes(rec)) return;'),
    'QB-0a boot membership recheck per iteration + post-url-await, tick sibling mirrored');
  ok(appSrc.includes('const growthNow = Math.max(growth, downNow - base.down);') &&
     appSrc.includes('downlinkGrowth: growthNow') &&
     appSrc.includes('connectedMs: connectedMsNow'),
    'QB-0b watcher verdict judged on post-probe counters');

  /* QB-1 ADV12-4 exact: b deleted while a's boot fetch
   * is held — b never fetched (its vault URL is not
   * even read: the iteration-top recheck fires first),
   * live c still is. */
  {
    const S = makeSubs(appSrc, { holdUrls: true });
    const run = S.api.refreshSubscriptionsOnBoot();
    await sleep(20);
    S.urlHolds[0].hold.resolve(); // a url
    await sleep(20);
    ok(S.fetched.join() === 'a', 'QB-1a boot refresh first fetch held');
    S.store.subscriptions.splice(1, 1); // delete b mid-loop
    S.holds[0].resolve();
    await sleep(20);
    ok(S.urlHolds.map((u) => u.id).join() === 'a,c',
      'QB-1b deleted sub skipped before its vault url read',
      'urlReads=' + S.urlHolds.map((u) => u.id).join());
    S.urlHolds[1].hold.resolve(); // c url
    await sleep(20);
    S.holds[1].resolve();
    await run;
    ok(S.fetched.join() === 'a,c',
      'QB-1 (ADV12-4) sub deleted mid-loop not fetched, live subs still refresh',
      'fetched=' + S.fetched.join());
  }

  /* QB-2 delete lands during the subscriptionUrl vault
   * await for a itself — import never starts for a. */
  {
    const S = makeSubs(appSrc, { holdUrls: true });
    const run = S.api.refreshSubscriptionsOnBoot();
    await sleep(20);
    ok(S.urlHolds.length === 1 && S.urlHolds[0].id === 'a',
      'QB-2a url vault read for a held');
    S.store.subscriptions.splice(0, 1); // delete a during its url await
    S.urlHolds[0].hold.resolve();
    await sleep(20);
    ok(S.fetched.length === 0 && S.urlHolds.length === 2,
      'QB-2 (ADV12-4) delete during url await: import not started',
      'fetched=' + S.fetched.join());
    S.urlHolds[1].hold.resolve();
    await sleep(20);
    S.holds[0].resolve();
    await sleep(20);
    S.urlHolds[2].hold.resolve();
    await sleep(20);
    S.holds[1].resolve();
    await run;
    ok(S.fetched.join() === 'b,c',
      'QB-2b remaining live subs still refresh', 'fetched=' + S.fetched.join());
  }

  /* QB-3 genuine NEGs: all live subs fetched; per-sub
   * autoUpdate off is not a boot opt-out (global toggle
   * governs, by design). */
  {
    const S = makeSubs(appSrc);
    S.store.subscriptions[1].autoUpdate = false;
    const run = S.api.refreshSubscriptionsOnBoot();
    await drainImports(S, 3);
    await run;
    ok(S.fetched.join() === 'a,b,c',
      'QB-3 (ADV12-4 NEG) live subs all boot-fetched, per-sub autoUpdate not a boot opt-out',
      'fetched=' + S.fetched.join());
  }

  /* QB-4 sibling: subAutoTick store-only branch — b
   * deleted during its url vault await is not imported. */
  {
    const S = makeSubs(appSrc, { holdUrls: true });
    const run = S.api.subAutoTick();
    await sleep(20);
    S.urlHolds[0].hold.resolve(); // a url
    await sleep(20);
    ok(S.fetched.join() === 'a', 'QB-4a tick first fetch held');
    S.holds[0].resolve();
    await sleep(20);
    ok(S.urlHolds.length === 2 && S.urlHolds[1].id === 'b',
      'QB-4b url vault read for b held');
    S.store.subscriptions.splice(1, 1); // delete b during its url await
    S.urlHolds[1].hold.resolve();
    await sleep(20);
    ok(S.fetched.join() === 'a' && S.urlHolds.length === 3,
      'QB-4 (ADV12-4 sibling) tick delete during url await: import not started',
      'fetched=' + S.fetched.join());
    S.urlHolds[2].hold.resolve();
    await sleep(20);
    S.holds[1].resolve();
    await run;
    ok(S.fetched.join() === 'a,c',
      'QB-4c remaining due subs still fetched', 'fetched=' + S.fetched.join());
  }

  /* QB-5 MUTATIONS boot: both membership rechecks
   * removed resurrects QB-1 (either alone still catches
   * a mid-loop delete; QB-1b locks the iteration-top
   * one's distinct effect, QB-2 the post-url one's);
   * post-url recheck alone removed resurrects QB-2. */
  {
    const mutated = appSrc
      .replace('    if (!(store.subscriptions || []).includes(s)) continue;\n', '')
      .replace('      if (!(store.subscriptions || []).includes(s)) continue;\n', '');
    ok(mutated !== appSrc &&
       !mutated.includes('includes(s)) continue'),
      'QB-5a harness: boot membership rechecks mutation applied');
    const S = makeSubs(mutated);
    const run = S.api.refreshSubscriptionsOnBoot();
    await sleep(20);
    S.store.subscriptions.splice(1, 1);
    await drainImports(S, 3);
    await run;
    ok(S.fetched.includes('b'),
      'QB-5 (ADV12-4 MUTATION) iteration recheck removed: deleted sub fetched — QB-1 bites',
      'fetched=' + S.fetched.join());
  }
  {
    const mutated = appSrc.replace(
      '      if (!(store.subscriptions || []).includes(s)) continue;\n', '');
    ok(mutated !== appSrc, 'QB-5b harness: boot post-url recheck mutation applied');
    const S = makeSubs(mutated, { holdUrls: true });
    const run = S.api.refreshSubscriptionsOnBoot();
    await sleep(20);
    S.store.subscriptions.splice(0, 1);
    S.urlHolds[0].hold.resolve();
    await sleep(20);
    ok(S.fetched.join() === 'a',
      'QB-5c (MUTATION) post-url recheck removed: deleted sub imported — QB-2 bites',
      'fetched=' + S.fetched.join());
    S.holds[0].resolve();
    await sleep(20);
    S.urlHolds[1].hold.resolve();
    await sleep(20);
    S.holds[1].resolve();
    await sleep(20);
    S.urlHolds[2].hold.resolve();
    await sleep(20);
    S.holds[2].resolve();
    await run;
  }

  /* QB-6 MUTATION tick sibling: post-url guard removed
   * resurrects QB-4. */
  {
    const mutated = appSrc.replace(
      '    if (!(store.subscriptions || []).includes(rec)) return;\n', '');
    ok(mutated !== appSrc, 'QB-6a harness: tick post-url guard mutation applied');
    const S = makeSubs(mutated, { holdUrls: true });
    const run = S.api.subAutoTick();
    await sleep(20);
    S.urlHolds[0].hold.resolve();
    await sleep(20);
    S.holds[0].resolve();
    await sleep(20);
    S.store.subscriptions.splice(1, 1);
    S.urlHolds[1].hold.resolve();
    await sleep(20);
    ok(S.fetched.join() === 'a,b',
      'QB-6 (MUTATION) tick guard removed: deleted sub imported — QB-4 bites',
      'fetched=' + S.fetched.join());
    S.holds[1].resolve();
    await sleep(20);
    S.urlHolds[2].hold.resolve();
    await sleep(20);
    S.holds[2].resolve();
    await run;
  }

  /* QB-7 ADV12-5 exact: probe held, downlink resumes
   * during it, probe lands failed — no alert, no count. */
  {
    const sess = SESSION_A();
    const W = makeWatcher({ session: sess });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    ok(W.probes.length === 1, 'QB-7a probe issued and held');
    sess.down = 50000; // traffic resumes during the probe
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 0 && W.w.failedProbes === 0,
      'QB-7 (ADV12-5) traffic resumed during probe: no alert/count',
      'alerts=' + W.alerts + ' failed=' + W.w.failedProbes);
    W.w.stop();
  }

  /* QB-8 standing alert + dismissal + count: resume
   * during the next probe clears immediately. */
  {
    const sess = SESSION_A();
    const W = makeWatcher({ session: sess });
    W.start();
    const t1 = W.w.tick();
    await sleep(20);
    W.probes[0].hold.resolve({ ok: false });
    await t1;
    W.w.dismissed = true;
    const clearsBefore = W.clears;
    const t2 = W.w.tick();
    await sleep(20);
    sess.down = 50000;
    W.probes[1].hold.resolve({ ok: false });
    await t2;
    ok(W.alerts === 1 && W.w.failedProbes === 0 &&
       W.w.dismissed === false && W.clears > clearsBefore,
      'QB-8 resume during probe clears standing alert, resets count/dismissal');
    W.w.stop();
  }

  /* QB-9 genuine NEGs: no resume still alerts; resume
   * up to the epsilon still alerts (probe bytes live
   * inside it); one byte past it clears. */
  {
    const sess = SESSION_A();
    const W = makeWatcher({ session: sess });
    W.start();
    const t1 = W.w.tick();
    await sleep(20);
    W.probes[0].hold.resolve({ ok: false });
    await t1;
    ok(W.alerts === 1 && W.w.failedProbes === 1,
      'QB-9 (ADV12-5 NEG) no traffic throughout: genuine blocked still alerts');
    W.w.stop();
  }
  {
    const sess = SESSION_A();
    const W = makeWatcher({ session: sess });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    sess.down = 1024; // exactly the epsilon
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 1 && W.w.failedProbes === 1,
      'QB-9b resume to exactly epsilon: still blocked verdict');
    W.w.stop();
  }
  {
    const sess = SESSION_A();
    const W = makeWatcher({ session: sess });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    sess.down = 1025; // one byte past the epsilon
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 0 && W.w.failedProbes === 0,
      'QB-9c resume one byte past epsilon: verdict clears');
    W.w.stop();
  }

  /* QB-10 adopted session: persisted-counter fallback
   * moving during the probe also clears (count never
   * increments toward the two-fail gate); genuine
   * adopted NEG still counts. */
  {
    const W = makeWatcher({ session: null });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    W.profile.downBytes = 50000;
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 0 && W.w.failedProbes === 0,
      'QB-10 adopted counter resumed during probe: no count toward two-fail gate');
    W.w.stop();
  }
  {
    const W = makeWatcher({ session: null });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 0 && W.w.failedProbes === 1,
      'QB-10b (NEG) adopted genuine blocked still counts first fail');
    W.w.stop();
  }

  /* QB-11 counter reset during the probe: window
   * evidence invalid — verdict drops untouched (count
   * and dismissal preserved, no alert, no clear). */
  {
    const sess = SESSION_A();
    sess.down = 100;
    const W = makeWatcher({ session: sess });
    W.start();
    W.w.failedProbes = 1;
    W.w.dismissed = true;
    const tick = W.w.tick();
    await sleep(20);
    sess.down = 0; // counter reset during the probe
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 0 && W.clears === 0 &&
       W.w.failedProbes === 1 && W.w.dismissed === true,
      'QB-11 counter reset during probe: verdict dropped untouched');
    W.w.stop();
  }

  /* QB-12 MUTATION watcher: verdict back on pre-probe
   * growth resurrects ADV12-5. */
  {
    const mutated = watcherChunk(appSrc).replace(
      'downlinkGrowth: growthNow', 'downlinkGrowth: growth');
    ok(mutated !== watcherChunk(appSrc), 'QB-12a harness: pre-probe growth mutation applied');
    const sess = SESSION_A();
    const W = makeWatcher({ session: sess, chunk: mutated });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    sess.down = 50000;
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 1 && W.w.failedProbes === 1,
      'QB-12 (ADV12-5 MUTATION) pre-probe growth judged: alert over resumed traffic — QB-7 bites');
    W.w.stop();
  }

  /* QB-13 MUTATION reset guard: removed — reset window
   * judges blocked and increments the count. */
  {
    const mutated = watcherChunk(appSrc).replace(
      '(downNow < down || downNow < base.down)) return;',
      '(false)) return;');
    ok(mutated !== watcherChunk(appSrc), 'QB-13a harness: reset-guard mutation applied');
    const sess = SESSION_A();
    sess.down = 100;
    const W = makeWatcher({ session: sess, chunk: mutated });
    W.start();
    W.w.failedProbes = 1;
    W.w.dismissed = true;
    const tick = W.w.tick();
    await sleep(20);
    sess.down = 0;
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.w.failedProbes === 2,
      'QB-13 (MUTATION) reset guard removed: invalid window counts — QB-11 bites',
      'failed=' + W.w.failedProbes);
    W.w.stop();
  }

  console.log('\n' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
