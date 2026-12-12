'use strict';
/* BUILD 2067 fix round RA — adversarial round-13
 * ADV13-1 (Low): delete during the import fetch or the
 * persist vault write resurrects what QB guarded before
 * it.
 *
 * Fix: identity membership recheck inside
 * importSubscription after fetchSubscriptionBody (and
 * again after the credential-delete loop) before any
 * mutation; registry branch rechecks rec membership
 * after S.updateSubscription before syncOneSubToStore;
 * persistSubscriptions/persistProfiles filter their
 * snapshot to current identity after the vault await
 * (extras added in the window preserved in memory,
 * dropped suburl keys vault-deleted, live-record
 * identity preserved across the assign, restore store
 * swap writes nothing).
 *
 * Method: REAL regions extracted verbatim from app.js
 * under stub vault/fetch/registry with held awaits.
 * Mutations remove each guard and resurrect its exact
 * shape. Run: node electron/tools/build2067-ra-stub-test.cjs */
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
const region = (src) =>
  sliceOf(src, 'let persistChain', 'async function persistProfiles()') +
  sliceOf(src, 'async function persistProfiles()',
    '/* Delete one profile') +
  sliceOf(src, 'function normalizeSubscription',
    'async function fetchSubscriptionBody') +
  sliceOf(src, 'async function persistSubscriptions()',
    '/* Resolve a subscription') +
  sliceOf(src, 'async function addProfiles',
    '/* ---------- import (B-3) ---------- */') +
  sliceOf(src, 'async function importSubscription',
    '/* Boot refresh (task 5)') +
  sliceOf(src, 'function dedupeProfilesById',
    'async function syncSubsProfilesToStore()') + // ADV16-1 helper
  sliceOf(src, 'async function syncOneSubToStore',
    'async function subAutoTick()');

const prof = (id, subId) => ({ id, name: id, engine: 'v2ray',
  protocol: 'vless', address: 'de.example.net', port: 443,
  uuid: 'uuid-' + id, ...(subId ? { subId, group: subId } : {}) });
const subRec = (id) => ({ id, name: id, updatedAt: 0, pin: '',
  hwid: '', autoUpdate: false, lastFetchedAt: 0,
  url: 'https://example.invalid/' + id + '?token=t' });

function makeWorld(src, opts) {
  const o = opts || {};
  const W = { vault: {}, disk: {}, diskWrites: [], errors: [],
    fetchHolds: [], vaultHolds: [], deleteCredHolds: [],
    updateHolds: [], fresh: [prof('fresh1', 'a')] };
  W.store = { profiles: [], subscriptions: [], selectedProfileId: null };
  const S = {
    findSubscription: (id) => ({ id }),
    updateSubscription: async () => {
      if (o.holdUpdate) {
        const hold = deferred();
        W.updateHolds.push(hold);
        await hold.promise;
      }
      return { count: W.fresh.length };
    },
    profilesOf: () => W.fresh.map((p) => ({ ...p })),
    subscriptionGroups: () => [],
  };
  const ctx = vm.createContext({
    console,
    window: { EmberV2raySubs: S },
    store: W.store,
    currentScreen: 'home',
    renderServersPage: () => {},
    settingGet: () => '',
    safeSubscriptionName: (name) =>
      (name && !/^https?:\/\//i.test(name)) ? name : 'Sub',
    EP: {
      splitProfileSecrets: (p) => {
        const pub = { ...p };
        delete pub.uuid;
        pub.credRef = 'cred:' + p.id;
        return { pub, secrets: p.uuid ? { uuid: p.uuid } : {} };
      },
      mergeProfileSecrets: (pub, secrets) => ({ ...pub, ...secrets }),
      parseSubscriptionBody: (body) => ({
        profiles: JSON.parse(body), errors: [], duplicates: 0 }),
    },
    carryTrafficCounters: () => {},
    selectedProfile: () => null,
    profileIdentityKey: (p) => p.id,
    storeSet: async (key, value) => {
      W.disk[key] = JSON.parse(JSON.stringify(value));
      W.diskWrites.push(key);
    },
    showSvcError: (e) => { W.errors.push(String((e && e.message) || e)); },
    showSvcNote: () => {},
    vaultPutMany: async (entries) => {
      if (o.holdVault) {
        const hold = deferred();
        W.vaultHolds.push(hold);
        await hold.promise;
      }
      Object.assign(W.vault, entries);
      return { written: Object.keys(entries), failed: [] };
    },
    vaultDeleteMany: async (keys) => {
      for (const k of keys) delete W.vault[k];
      return { deleted: keys };
    },
    secretsListKeys: async () =>
      ({ keys: Object.keys(W.vault), corrupt: false }),
    deleteProfileCredentials: async (id) => {
      if (o.holdDeleteCred) {
        const hold = deferred();
        W.deleteCredHolds.push(hold);
        await hold.promise;
      }
      delete W.vault['cred:' + id];
    },
    deleteManyProfileCredentials: async (ids) => {
      for (const id of ids) delete W.vault['cred:' + id];
    },
    subscriptionUrl: async (s) =>
      s.url || W.vault['suburl:' + s.id] || '',
    subscriptionFallbackUrl: async () => '',
    fetchSubscriptionBody: async () => {
      if (o.holdFetch) {
        const hold = deferred();
        W.fetchHolds.push(hold);
        await hold.promise;
      }
      return { text: JSON.stringify([prof('n1'), prof('n2')]),
        quota: null };
    },
  });
  vm.runInContext(region(src) +
    '\nthis.__api = { importSubscription, autoUpdateOneSubscription,' +
    ' persistProfiles, persistSubscriptions };', ctx);
  W.ctx = ctx;
  W.api = ctx.__api;
  W.deleteSub = (id) => {
    W.store.profiles = W.store.profiles.filter((p) => p.subId !== id);
    W.store.subscriptions =
      W.store.subscriptions.filter((x) => x.id !== id);
  };
  return W;
}

(async () => {
  /* RA-0 source locks */
  ok((appSrc.match(/Subscription was removed while it was fetching/g) || [])
      .length === 2 &&
     appSrc.includes('const stillMember = (store.subscriptions || []).includes(rec);'),
    'RA-0a import post-fetch + post-delete-loop rechecks, registry recheck present');
  ok(appSrc.includes('const livePairs = pairs.filter(({ p }) => currentProfiles.includes(p));') &&
     appSrc.includes('const livePairs = pairs.filter(({ sub }) => currentSubs.includes(sub));') &&
     appSrc.includes('store.subscriptions = [...livePairs.map(x => x.sub), ...extras];'),
    'RA-0b both persists filter snapshot to current identity; live-record assign');

  /* RA-1 ADV13-1 exact: delete during the import fetch —
   * no orphan profiles, no re-vaulted credentials, no
   * quota mutation on the dead record. */
  {
    const W = makeWorld(appSrc, { holdFetch: true });
    const a = subRec('a'); a.quota = 'sentinel';
    W.store.subscriptions = [a, subRec('b')];
    W.store.profiles = [prof('old1', 'a')];
    const run = W.api.importSubscription(a.url, a);
    await sleep(20);
    ok(W.fetchHolds.length === 1, 'RA-1a import fetch held');
    W.deleteSub('a');
    W.fetchHolds[0].resolve();
    const note = await run;
    ok(/removed while it was fetching/.test(note) &&
       !W.store.profiles.some((p) => p.subId === 'a') &&
       !W.vault['cred:n1'] && a.quota === 'sentinel' &&
       W.store.subscriptions.length === 1,
      'RA-1 (ADV13-1) delete during import fetch: skipped, nothing resurrected',
      'note=' + note + ' profiles=' + W.store.profiles.map((p) => p.id).join());
  }

  /* RA-2 genuine NEG: live subscription imports, old
   * members replaced, identity preserved across the
   * persist (same record object, URL stripped+vaulted). */
  {
    const W = makeWorld(appSrc);
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('old1', 'a')];
    const note = await W.api.importSubscription(a.url, a);
    ok(/2 config\(s\) imported/.test(note) &&
       W.store.profiles.map((p) => p.id).join() === 'n1,n2' &&
       W.store.subscriptions[0] === a && a.url === undefined &&
       W.vault['suburl:a'] === 'https://example.invalid/a?token=t' &&
       W.disk.subscriptions[0].url === undefined,
      'RA-2 (NEG) live import succeeds, record identity kept, URL vaulted+stripped',
      'note=' + note);
  }

  /* RA-3 genuine NEG: fresh import (no existing record
   * to delete) still creates the subscription. */
  {
    const W = makeWorld(appSrc);
    const note = await W.api.importSubscription(
      'https://example.invalid/new?token=t');
    ok(/2 config\(s\) imported/.test(note) &&
       W.store.subscriptions.length === 1 &&
       W.store.profiles.length === 2 &&
       W.store.profiles.every((p) => p.subId === W.store.subscriptions[0].id),
      'RA-3 (NEG) fresh import creates record + profiles', 'note=' + note);
  }

  /* RA-4 sibling: delete during the credential-delete
   * loop (after the post-fetch recheck passed). */
  {
    const W = makeWorld(appSrc, { holdDeleteCred: true });
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('old1', 'a'), prof('old2', 'a')];
    const run = W.api.importSubscription(a.url, a);
    await sleep(20);
    ok(W.deleteCredHolds.length === 1,
      'RA-4a credential-delete loop held');
    W.deleteSub('a');
    W.deleteCredHolds[0].resolve();
    await sleep(20);
    if (W.deleteCredHolds[1]) W.deleteCredHolds[1].resolve();
    const note = await run;
    ok(/removed while it was fetching/.test(note) &&
       !W.store.profiles.some((p) => p.subId === 'a'),
      'RA-4 delete during credential-delete loop: addProfiles never resurrects',
      'profiles=' + W.store.profiles.map((p) => p.id).join());
  }

  /* RA-5 genuine NEG: a persistSubscriptions landing
   * during the fetch must not break identity membership
   * (the pub-copy assign used to detach the record). */
  {
    const W = makeWorld(appSrc, { holdFetch: true });
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('old1', 'a')];
    const run = W.api.importSubscription(a.url, a);
    await sleep(20);
    await W.api.persistSubscriptions();
    ok(W.store.subscriptions[0] === a,
      'RA-5a persist during fetch keeps record identity');
    W.fetchHolds[0].resolve();
    const note = await run;
    ok(/2 config\(s\) imported/.test(note) &&
       W.store.profiles.map((p) => p.id).join() === 'n1,n2',
      'RA-5 (NEG) import survives a concurrent persist', 'note=' + note);
  }

  /* RA-6 registry exact: delete during
   * S.updateSubscription — syncOneSubToStore never
   * re-adds the registry profiles. */
  {
    const W = makeWorld(appSrc, { holdUpdate: true });
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('old1', 'a')];
    const run = W.api.autoUpdateOneSubscription(a);
    await sleep(20);
    ok(W.updateHolds.length === 1, 'RA-6a registry update held');
    W.deleteSub('a');
    W.updateHolds[0].resolve();
    await run;
    ok(!W.store.profiles.some((p) => p.subId === 'a') &&
       W.store.subscriptions.length === 0,
      'RA-6 (ADV13-1 registry) delete during registry fetch: sync skipped',
      'profiles=' + W.store.profiles.map((p) => p.id).join());
  }

  /* RA-7 registry genuine NEG: live record syncs. */
  {
    const W = makeWorld(appSrc);
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('old1', 'a')];
    await W.api.autoUpdateOneSubscription(a);
    ok(W.store.profiles.map((p) => p.id).join() === 'fresh1' &&
       W.disk.profiles.map((p) => p.id).join() === 'fresh1',
      'RA-7 (NEG) live registry subscription syncs to store + disk');
  }

  /* RA-8 persistSubscriptions exact: delete during the
   * vault write — record stays deleted in memory + disk,
   * its URL is not left re-vaulted. */
  {
    const W = makeWorld(appSrc, { holdVault: true });
    const a = subRec('a'), b = subRec('b');
    W.store.subscriptions = [a, b];
    const run = W.api.persistSubscriptions();
    await sleep(20);
    ok(W.vaultHolds.length === 1, 'RA-8a persist vault write held');
    W.deleteSub('a');
    delete W.vault['suburl:a']; // delete handler vault delete
    W.vaultHolds[0].resolve();
    await run;
    ok(W.store.subscriptions.length === 1 &&
       W.store.subscriptions[0] === b &&
       W.disk.subscriptions.map((s) => s.id).join() === 'b' &&
       !W.vault['suburl:a'] && !!W.vault['suburl:b'] &&
       b.url === undefined,
      'RA-8 (ADV13-1 persist) delete during vault write: no resurrection, URL not re-vaulted',
      'mem=' + W.store.subscriptions.map((s) => s.id).join() +
      ' disk=' + (W.disk.subscriptions || []).map((s) => s.id).join() +
      ' vault=' + Object.keys(W.vault).join());
  }

  /* RA-9 extras NEG: a subscription added during the
   * vault window survives in memory, stays out of the
   * snapshot storeSet, and its queued persist lands it. */
  {
    const W = makeWorld(appSrc, { holdVault: true });
    const a = subRec('a');
    W.store.subscriptions = [a];
    const run = W.api.persistSubscriptions();
    await sleep(20);
    const c = subRec('c');
    W.store.subscriptions = [...W.store.subscriptions, c];
    W.vaultHolds[0].resolve();
    await run;
    ok(W.store.subscriptions.includes(c) &&
       W.disk.subscriptions.map((s) => s.id).join() === 'a',
      'RA-9a addition during vault window kept in memory, not in snapshot disk write');
    const run2 = W.api.persistSubscriptions();
    await sleep(20);
    W.vaultHolds[1].resolve();
    await run2;
    ok(W.disk.subscriptions.map((s) => s.id).join() === 'a,c' &&
       !!W.vault['suburl:c'] && c.url === undefined,
      'RA-9 (NEG) queued persist lands the added subscription + vaults its URL');
  }

  /* RA-10 persistProfiles exact: delete during the
   * vault write — deleted profile stays off disk, its
   * credential is swept, live profile persists. */
  {
    const W = makeWorld(appSrc, { holdVault: true });
    W.store.profiles = [prof('p1'), prof('p2')];
    const run = W.api.persistProfiles();
    await sleep(20);
    ok(W.vaultHolds.length === 1, 'RA-10a profile persist vault held');
    W.store.profiles = W.store.profiles.filter((p) => p.id !== 'p1');
    W.vaultHolds[0].resolve();
    await run;
    ok(W.disk.profiles.map((p) => p.id).join() === 'p2' &&
       !W.vault['cred:p1'] && !!W.vault['cred:p2'],
      'RA-10 (ADV13-1 persist) deleted profile not revived on disk, cred swept',
      'disk=' + (W.disk.profiles || []).map((p) => p.id).join() +
      ' vault=' + Object.keys(W.vault).join());
  }

  /* RA-11 persistProfiles addition NEG: added during
   * the window rides its queued persist to disk. */
  {
    const W = makeWorld(appSrc, { holdVault: true });
    W.store.profiles = [prof('p1')];
    const run = W.api.persistProfiles();
    await sleep(20);
    W.store.profiles = [...W.store.profiles, prof('p3')];
    const queued = W.api.persistProfiles();
    W.vaultHolds[0].resolve();
    await run;
    await sleep(20);
    if (W.vaultHolds[1]) W.vaultHolds[1].resolve();
    await queued;
    ok(W.disk.profiles.map((p) => p.id).join() === 'p1,p3' &&
       !!W.vault['cred:p3'],
      'RA-11 (NEG) profile added during vault window lands via queued persist',
      'disk=' + (W.disk.profiles || []).map((p) => p.id).join());
  }

  /* RA-12 restore swap: store object replaced during
   * the vault window — the stale persist writes nothing
   * over the restored state. */
  {
    const W = makeWorld(appSrc, { holdVault: true });
    W.store.subscriptions = [subRec('a')];
    W.store.profiles = [prof('p1')];
    const run = W.api.persistSubscriptions();
    await sleep(20);
    const restored = { profiles: [prof('r1')],
      subscriptions: [subRec('r')], selectedProfileId: null };
    W.ctx.store = restored;
    W.store = restored;
    W.vaultHolds[0].resolve();
    await run;
    ok(!W.disk.subscriptions &&
       W.store.subscriptions.map((s) => s.id).join() === 'r',
      'RA-12 restore store swap during vault window: stale persist writes nothing');
  }

  /* RA-13 delete-then-re-add same id during the vault
   * window: the new record (extra) survives and the
   * id's vaulted URL is not orphan-deleted. */
  {
    const W = makeWorld(appSrc, { holdVault: true });
    const a = subRec('a'), b = subRec('b');
    W.store.subscriptions = [a, b];
    const run = W.api.persistSubscriptions();
    await sleep(20);
    W.deleteSub('a');
    const a2 = subRec('a');
    W.store.subscriptions = [...W.store.subscriptions, a2];
    W.vaultHolds[0].resolve();
    await run;
    ok(W.store.subscriptions.includes(a2) &&
       !W.store.subscriptions.includes(a) &&
       !!W.vault['suburl:a'],
      'RA-13 delete-then-re-add same id: new record kept, URL key not orphan-deleted');
  }

  /* RA-14 MUTATION post-fetch recheck removed:
   * RA-1 resurrects. */
  {
    const mutated = appSrc.replace(
      "  if (existing && !(store.subscriptions || []).includes(sub)) {\n" +
      "    return 'Subscription was removed while it was fetching — import skipped.';\n" +
      '  }\n', '');
    ok(mutated !== appSrc, 'RA-14a harness: post-fetch recheck mutation applied');
    const W = makeWorld(mutated, { holdFetch: true });
    const a = subRec('a'); a.quota = 'sentinel';
    W.store.subscriptions = [a];
    W.store.profiles = [prof('old1', 'a')];
    const run = W.api.importSubscription(a.url, a);
    await sleep(20);
    W.deleteSub('a');
    W.fetchHolds[0].resolve();
    await run;
    /* The loop recheck still catches the orphan shape
     * (defense in depth); the post-fetch recheck's
     * distinct effect is no mutation at all on the dead
     * record — quota is its witness. */
    ok(a.quota !== 'sentinel',
      'RA-14 (MUTATION) post-fetch recheck removed: dead record mutated — RA-1 bites',
      'quota=' + a.quota);
  }

  /* RA-15 MUTATION credential-loop recheck removed:
   * RA-4 resurrects. */
  {
    const mutated = appSrc.replace(
      "    if (!(store.subscriptions || []).includes(sub)) {\n" +
      "      return 'Subscription was removed while it was fetching — import skipped.';\n" +
      '    }\n', '');
    ok(mutated !== appSrc, 'RA-15a harness: loop recheck mutation applied');
    const W = makeWorld(mutated, { holdDeleteCred: true });
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('old1', 'a')];
    const run = W.api.importSubscription(a.url, a);
    await sleep(20);
    W.deleteSub('a');
    W.deleteCredHolds[0].resolve();
    await run;
    ok(W.store.profiles.some((p) => p.subId === 'a'),
      'RA-15 (MUTATION) loop recheck removed: orphans resurrected — RA-4 bites');
  }

  /* RA-16 MUTATION registry recheck removed:
   * RA-6 resurrects. */
  {
    const mutated = appSrc.replace(
      '    const stillMember = (store.subscriptions || []).includes(rec);\n' +
      '    if (!stillMember) return;\n', '');
    ok(mutated !== appSrc, 'RA-16a harness: registry recheck mutation applied');
    const W = makeWorld(mutated, { holdUpdate: true });
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('old1', 'a')];
    const run = W.api.autoUpdateOneSubscription(a);
    await sleep(20);
    W.deleteSub('a');
    W.updateHolds[0].resolve();
    await run;
    ok(W.store.profiles.some((p) => p.subId === 'a'),
      'RA-16 (MUTATION) registry recheck removed: sync resurrects — RA-6 bites');
  }

  /* RA-17 MUTATION persistSubscriptions identity filter
   * removed: RA-8 resurrects. */
  {
    const mutated = appSrc.replace(
      'const livePairs = pairs.filter(({ sub }) => currentSubs.includes(sub));',
      'const livePairs = pairs;');
    ok(mutated !== appSrc, 'RA-17a harness: subs filter mutation applied');
    const W = makeWorld(mutated, { holdVault: true });
    const a = subRec('a'), b = subRec('b');
    W.store.subscriptions = [a, b];
    const run = W.api.persistSubscriptions();
    await sleep(20);
    W.deleteSub('a');
    W.vaultHolds[0].resolve();
    await run;
    ok(W.store.subscriptions.includes(a) &&
       W.disk.subscriptions.some((s) => s.id === 'a'),
      'RA-17 (MUTATION) subs snapshot unfiltered: deleted sub resurrected — RA-8 bites');
  }

  /* RA-18 MUTATION persistProfiles identity filter
   * removed: RA-10 disk revival returns. */
  {
    const mutated = appSrc.replace(
      'const livePairs = pairs.filter(({ p }) => currentProfiles.includes(p));',
      'const livePairs = pairs;');
    ok(mutated !== appSrc, 'RA-18a harness: profiles filter mutation applied');
    const W = makeWorld(mutated, { holdVault: true });
    W.store.profiles = [prof('p1'), prof('p2')];
    const run = W.api.persistProfiles();
    await sleep(20);
    W.store.profiles = W.store.profiles.filter((p) => p.id !== 'p1');
    W.vaultHolds[0].resolve();
    await run;
    ok(W.disk.profiles.some((p) => p.id === 'p1'),
      'RA-18 (MUTATION) profiles snapshot unfiltered: deleted profile revived on disk — RA-10 bites');
  }

  /* RA-19 MUTATION pub-copy assign restored: identity
   * breaks across a persist — RA-5 import aborts. */
  {
    const mutated = appSrc.replace(
      'store.subscriptions = [...livePairs.map(x => x.sub), ...extras];',
      'store.subscriptions = [...pubs, ...extras];');
    ok(mutated !== appSrc, 'RA-19a harness: pub-copy assign mutation applied');
    const W = makeWorld(mutated, { holdFetch: true });
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('old1', 'a')];
    const run = W.api.importSubscription(a.url, a);
    await sleep(20);
    await W.api.persistSubscriptions();
    W.fetchHolds[0].resolve();
    const note = await run;
    ok(W.store.subscriptions[0] !== a &&
       /removed while it was fetching/.test(note),
      'RA-19 (MUTATION) pub-copy assign detaches record, live import aborted — RA-5 bites',
      'note=' + note);
  }

  /* RA-20 MUTATION extras dropped: RA-9 addition lost.
   * MUTATION store-swap guard removed: RA-12 stale
   * persist overwrites restored disk state. */
  {
    const mutated = appSrc.replace(
      'const extras = currentSubs.filter(x => !pairs.some(({ sub }) => sub === x));',
      'const extras = [];');
    ok(mutated !== appSrc, 'RA-20a harness: extras mutation applied');
    const W = makeWorld(mutated, { holdVault: true });
    W.store.subscriptions = [subRec('a')];
    const run = W.api.persistSubscriptions();
    await sleep(20);
    const c = subRec('c');
    W.store.subscriptions = [...W.store.subscriptions, c];
    W.vaultHolds[0].resolve();
    await run;
    ok(!W.store.subscriptions.includes(c),
      'RA-20 (MUTATION) extras dropped: addition in vault window lost — RA-9 bites');
  }
  {
    const mutated = appSrc.split(
      '  if (store !== storeAtStart) return true;\n').join('');
    ok(mutated !== appSrc, 'RA-20b harness: store-swap guard mutation applied');
    const W = makeWorld(mutated, { holdVault: true });
    W.store.subscriptions = [subRec('a')];
    const run = W.api.persistSubscriptions();
    await sleep(20);
    const restored = { profiles: [],
      subscriptions: [subRec('r')], selectedProfileId: null };
    W.ctx.store = restored;
    W.store = restored;
    W.vaultHolds[0].resolve();
    await run;
    ok(!!W.disk.subscriptions,
      'RA-20c (MUTATION) store-swap guard removed: stale persist writes over restore — RA-12 bites');
  }

  console.log('\n' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
