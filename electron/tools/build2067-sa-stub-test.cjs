'use strict';
/* BUILD 2067 fix round SA — adversarial round-14
 * ADV14-1 + ADV14-2 (both Low): a delete IN PROGRESS
 * defeated RA's membership rechecks, and manual
 * Update-all re-added a store-deleted registry sub.
 *
 * Fix: the Remove handler removes membership
 * synchronously right after confirm, before any await
 * (store record + profiles filtered, registry
 * removeSubscription wired in the same step, guarded
 * for built-in / store-only), and
 * syncSubsProfilesToStore skips a non-built-in registry
 * subscription with no store record in BOTH its profile
 * loop and its quota loop (built-ins keep syncing by
 * design). Delete-handler audit: profile Delete already
 * filters synchronously after confirm; routing-rule
 * delete re-reads its list after confirm with no
 * importer racing it; restore swaps the store object
 * (RA stale-persist guard).
 *
 * Method: REAL regions extracted verbatim from app.js
 * (Remove handler via subscriptionMenuItems, import,
 * registry auto branch, syncSubsProfilesToStore, both
 * persists) under stub vault/fetch/registry with held
 * awaits. Mutations restore each mechanism's absence
 * and resurrect its exact shape.
 * Run: node electron/tools/build2067-sa-stub-test.cjs */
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
  sliceOf(src, 'function profileIdentityKey(p)',
    '/* BUILD 2067 fix ADV10-2') +
  sliceOf(src, 'function normalizeSubscription',
    'async function fetchSubscriptionBody') +
  sliceOf(src, 'async function persistSubscriptions()',
    '/* Resolve a subscription') +
  sliceOf(src, 'async function addProfiles',
    '/* ---------- import (B-3) ---------- */') +
  sliceOf(src, 'async function importSubscription',
    '/* Boot refresh (task 5)') +
  sliceOf(src, 'async function syncOneSubToStore',
    'async function subAutoTick()') +
  sliceOf(src, 'function subscriptionMenuItems(g)',
    'function renderServersPage()');

const prof = (id, subId) => ({ id, name: id, engine: 'v2ray',
  protocol: 'vless', address: 'de.example.net', port: 443,
  uuid: 'uuid-' + id, ...(subId ? { subId, group: subId } : {}) });
const subRec = (id) => ({ id, name: id, updatedAt: 0, pin: '',
  hwid: '', autoUpdate: false, lastFetchedAt: 0,
  url: 'https://example.invalid/' + id + '?token=t' });

function makeWorld(src, opts) {
  const o = opts || {};
  const W = { vault: {}, disk: {}, errors: [], registry: [],
    members: {}, groups: [], freshBySub: {},
    fetchHolds: [], vaultHolds: [], deleteCredHolds: [],
    updateHolds: [], removeRegistryCalls: [] };
  W.store = { profiles: [], subscriptions: [], selectedProfileId: null };
  const S = {
    allSubscriptions: () => W.registry.map((s) => ({ ...s })),
    findSubscription: (id) =>
      W.registry.find((s) => s.id === id) || null,
    removeSubscription: (id) => {
      const sub = W.registry.find((s) => s.id === id);
      if (sub && sub.builtin) {
        throw new Error('A built-in subscription cannot be removed');
      }
      if (!sub) throw new Error('No such subscription: ' + String(id));
      W.removeRegistryCalls.push(id);
      W.registry = W.registry.filter((s) => s.id !== id);
      delete W.members[id];
      delete W.vault['suburl:' + id]; // registry fire-and-forget delete
    },
    updateSubscription: async (id) => {
      const sub = W.registry.find((s) => s.id === id);
      if (!sub) throw new Error('No such subscription: ' + String(id));
      if (o.holdUpdate) {
        const hold = deferred();
        W.updateHolds.push(hold);
        await hold.promise;
      }
      /* Real shape: members are assigned after the fetch
       * even if the registry record was removed meanwhile. */
      W.members[id] = (W.freshBySub[id] || []).map((p) => ({ ...p }));
      return { count: W.members[id].length };
    },
    updateAllSubscriptions: async () => {
      const results = [];
      for (const sub of S.allSubscriptions()) {
        try { results.push(await S.updateSubscription(sub.id)); }
        catch (e) { results.push({ sub, count: 0, errors: [String(e.message || e)] }); }
      }
      return results;
    },
    profilesOf: (id) => (W.members[id] || []).map((p) => ({ ...p })),
    subscriptionGroups: () => W.groups,
  };
  W.S = S;
  const ctx = vm.createContext({
    console,
    window: { EmberV2raySubs: S },
    store: W.store,
    currentScreen: 'home',
    renderServersPage: () => {},
    emberConfirm: async () => o.confirm !== false,
    emberPrompt: async () => null,
    settingGet: () => '',
    safeSubscriptionName: (name) =>
      (name && !/^https?:\/\//i.test(name)) ? name : 'Sub',
    confirmPlainHttpSubscription: async () => true,
    EP: {
      isCustomProfile: () => false,
      customConfigHash: () => '',
      splitProfileSecrets: (p) => {
        const pub = { ...p };
        delete pub.uuid;
        pub.credRef = 'cred:' + p.id;
        return { pub, secrets: p.uuid ? { uuid: p.uuid } : {} };
      },
      mergeProfileSecrets: (pub, secrets) => ({ ...pub, ...secrets }),
      parseSubscriptionBody: (body) => ({
        profiles: JSON.parse(body), errors: [], duplicates: 0 }),
      pickSubscriptionQuota: (grp, rec) => {
        if (grp && grp.quota) {
          return { source: 'group', quota: grp.quota,
            at: Number(grp.quotaAt) || Number(grp.updatedAt) || 0 };
        }
        if (rec && rec.quota) {
          return { source: 'record', quota: rec.quota,
            at: Number(rec.quotaAt) || 0 };
        }
        return { source: 'none', quota: null, at: 0 };
      },
    },
    selectedProfile: () =>
      (W.store.profiles || []).find(
        (p) => p.id === W.store.selectedProfileId) || null,
    storeSet: async (key, value) => {
      W.disk[key] = JSON.parse(JSON.stringify(value));
    },
    showSvcError: (e) => { W.errors.push(String((e && e.message) || e)); },
    showSvcNote: () => {},
    vaultPutMany: async (entries) => {
      if (o.holdVaultOnce && !W.vaultHoldUsed) {
        W.vaultHoldUsed = true;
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
    ' syncSubsProfilesToStore, subscriptionMenuItems,' +
    ' persistProfiles, persistSubscriptions };', ctx);
  W.ctx = ctx;
  W.api = ctx.__api;
  W.removeSub = (id, profiles) => {
    const items = W.api.subscriptionMenuItems(
      { subId: id, name: id, builtin: false, profiles: profiles || [] });
    const item = items.find((i) => i.label === 'Remove subscription');
    if (!item) throw new Error('Remove item missing for ' + id);
    return item.fn();
  };
  W.drainDeleteCred = async () => {
    let i = 0;
    while (i < W.deleteCredHolds.length) {
      W.deleteCredHolds[i++].resolve();
      await sleep(10);
    }
  };
  return W;
}

(async () => {
  /* SA-0 source locks: membership-first order in the
   * Remove handler, registry wiring, both sync checks,
   * profile Delete already synchronous (audit). */
  {
    const menu = sliceOf(appSrc, 'function subscriptionMenuItems(g)',
      'function renderServersPage()');
    const recAt = menu.indexOf(
      'store.subscriptions = (store.subscriptions || []).filter(x => x.id !== subId);');
    const loopAt = menu.indexOf(
      'for (const pr of removed) {'); // ADV16-1 live-copy guard inside
    ok(recAt >= 0 && loopAt > recAt &&
       menu.includes('try { regS.removeSubscription(subId); } catch {}'),
      'SA-0a Remove: record filtered before credential loop, registry remove wired');
    ok((appSrc.match(/if \(!syncableSub\(sub\)\) continue;/g) || [])
        .length === 2,
      'SA-0b syncSubsProfilesToStore membership check in profile + quota loops');
    /* ADV16-1: Delete is removeOneProfile — one
     * occurrence spliced synchronously before its
     * credential await (pin updated to the new shape). */
    const delFn = sliceOf(appSrc, 'async function removeOneProfile(p)',
      '/* BUILD 2062 (B-3) FIX-ROUND-1 (C-1): boot');
    const delAt = delFn.indexOf('list.splice(idx, 1);');
    const delCredAt = delFn.indexOf(
      'await deleteProfileCredentials(p.id);', delAt);
    ok(delAt >= 0 && delCredAt > delAt &&
       appSrc.includes('await removeOneProfile(p);'),
      'SA-0c audit: profile Delete splices synchronously before its credential await');
  }

  /* SA-1 ADV14-1 exact: import fetch held before Remove,
   * released DURING the delete's credential loop. The
   * real handler order is driven, not a simulated
   * record+profiles delete. */
  {
    const W = makeWorld(appSrc, { holdFetch: true, holdDeleteCred: true });
    const a = subRec('a'), b = subRec('b');
    W.store.subscriptions = [a, b];
    W.store.profiles = [prof('old1', 'a'), prof('old2', 'a'), prof('m1')];
    W.registry = [{ id: 'a', name: 'a', builtin: false }];
    W.vault = { 'cred:old1': 'x', 'cred:old2': 'x', 'cred:m1': 'x',
      'suburl:a': a.url };
    const run = W.api.importSubscription(a.url, a);
    await sleep(20);
    ok(W.fetchHolds.length === 1, 'SA-1a import fetch held');
    const removing = W.removeSub('a', W.store.profiles.slice(0, 2));
    await sleep(20);
    ok(W.deleteCredHolds.length === 1 &&
       !W.store.subscriptions.includes(a) &&
       !W.store.profiles.some((p) => p.subId === 'a') &&
       W.registry.length === 0,
      'SA-1b delete in progress: membership + registry already gone during credential loop');
    W.fetchHolds[0].resolve();
    const note = await run;
    await W.drainDeleteCred();
    await removing;
    ok(/removed while it was fetching/.test(note) &&
       !W.store.profiles.some((p) => p.subId === 'a') &&
       !(W.disk.profiles || []).some((p) => p.subId === 'a') &&
       (W.disk.subscriptions || []).map((s) => s.id).join() === 'b' &&
       !W.vault['cred:n1'] && !W.vault['cred:n2'] &&
       !W.vault['cred:old1'] && !W.vault['suburl:a'] &&
       !!W.vault['cred:m1'],
      'SA-1 (ADV14-1) import released during delete loop: skipped, no orphans store/disk/vault',
      'note=' + note + ' profiles=' + W.store.profiles.map((p) => p.id).join() +
      ' disk=' + (W.disk.profiles || []).map((p) => p.id).join());
  }

  /* SA-2 ADV14-1 registry sibling: auto-update fetch
   * held, Remove in progress, fetch released — the
   * branch recheck now sees membership gone, and even
   * the repopulated registry members cannot sync back. */
  {
    const W = makeWorld(appSrc, { holdUpdate: true, holdDeleteCred: true });
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('old1', 'a')];
    W.registry = [{ id: 'a', name: 'a', builtin: false }];
    W.freshBySub = { a: [prof('fresh1', 'a')] };
    W.vault = { 'cred:old1': 'x', 'suburl:a': a.url };
    const run = W.api.autoUpdateOneSubscription(a);
    await sleep(20);
    const removing = W.removeSub('a', [prof('old1', 'a')]);
    await sleep(20);
    ok(W.updateHolds.length === 1 && W.deleteCredHolds.length === 1 &&
       W.registry.length === 0,
      'SA-2a registry fetch + delete credential loop both held, registry already removed');
    W.updateHolds[0].resolve();
    await run;
    await W.drainDeleteCred();
    await removing;
    const added = await W.api.syncSubsProfilesToStore();
    ok(added === 0 &&
       !W.store.profiles.some((p) => p.subId === 'a') &&
       !(W.disk.profiles || []).some((p) => p.subId === 'a') &&
       W.store.subscriptions.length === 0 && !W.vault['cred:fresh1'],
      'SA-2 (ADV14-1 registry) auto branch + later sync: nothing resurrected',
      'added=' + added + ' profiles=' + W.store.profiles.map((p) => p.id).join());
  }

  /* SA-3 ADV14-2 exact: legacy registry sub absent from
   * the store, manual Update-all (updateAll + sync) with
   * quota — profiles, credentials and record all stay
   * deleted; a pre-existing orphan is cleaned, manual
   * profiles preserved. */
  {
    const W = makeWorld(appSrc);
    W.store.subscriptions = [];
    W.store.profiles = [prof('orphanOld', 'a'), prof('m1')];
    W.registry = [{ id: 'a', name: 'a', builtin: false }];
    W.freshBySub = { a: [prof('fresh1', 'a'), prof('fresh2', 'a')] };
    W.groups = [{ id: 'a', updatedAt: Date.now(),
      quota: { total: 100 }, quotaAt: Date.now() }];
    W.vault = { 'cred:orphanOld': 'x', 'cred:m1': 'x' };
    await W.S.updateAllSubscriptions();
    const added = await W.api.syncSubsProfilesToStore();
    ok(added === 0 &&
       W.store.profiles.map((p) => p.id).join() === 'm1' &&
       (W.disk.profiles || []).map((p) => p.id).join() === 'm1' &&
       W.store.subscriptions.length === 0 &&
       !W.vault['cred:fresh1'] && !W.vault['cred:orphanOld'] &&
       !!W.vault['cred:m1'],
      'SA-3 (ADV14-2) Update-all on store-deleted registry sub: no profiles/creds/record return',
      'added=' + added + ' profiles=' + W.store.profiles.map((p) => p.id).join() +
      ' subs=' + W.store.subscriptions.map((s) => s.id).join());
  }

  /* SA-4 genuine NEG: built-in with no store record
   * still syncs and its quota record is created. */
  {
    const W = makeWorld(appSrc);
    W.registry = [{ id: 'builtin-darkpx', name: 'DarkPX', builtin: true }];
    W.freshBySub = { 'builtin-darkpx': [prof('bf1', 'builtin-darkpx')] };
    W.groups = [{ id: 'builtin-darkpx', updatedAt: Date.now(),
      quota: { total: 100 }, quotaAt: Date.now() }];
    await W.S.updateAllSubscriptions();
    const added = await W.api.syncSubsProfilesToStore();
    ok(added === 1 &&
       W.store.profiles.map((p) => p.id).join() === 'bf1' &&
       W.store.subscriptions.length === 1 &&
       W.store.subscriptions[0].id === 'builtin-darkpx' &&
       W.store.subscriptions[0].quota.total === 100 &&
       !!W.vault['cred:bf1'],
      'SA-4 (NEG) built-in without store record syncs, quota record created');
  }

  /* SA-5 genuine NEG: non-built-in WITH a store record
   * syncs, replaces old members, quota lands. */
  {
    const W = makeWorld(appSrc);
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('old1', 'a'), prof('m1')];
    W.registry = [{ id: 'a', name: 'a', builtin: false }];
    W.freshBySub = { a: [prof('fresh1', 'a')] };
    W.groups = [{ id: 'a', updatedAt: Date.now(),
      quota: { total: 50 }, quotaAt: Date.now() }];
    W.vault = { 'cred:old1': 'x', 'cred:m1': 'x' };
    await W.S.updateAllSubscriptions();
    const added = await W.api.syncSubsProfilesToStore();
    ok(added === 1 &&
       W.store.profiles.map((p) => p.id).join() === 'm1,fresh1' &&
       a.quota && a.quota.total === 50 &&
       !!W.vault['cred:fresh1'] && !W.vault['cred:old1'],
      'SA-5 (NEG) live non-built-in syncs, old replaced, quota on record',
      'profiles=' + W.store.profiles.map((p) => p.id).join());
  }

  /* SA-6 genuine NEGs: Remove of a store-only sub (no
   * registry entry — removeSubscription would throw)
   * and of a registry-only sub (no store record) both
   * complete cleanly. */
  {
    const W = makeWorld(appSrc);
    const a = subRec('a'), b = subRec('b');
    W.store.subscriptions = [a, b];
    W.store.profiles = [prof('old1', 'a'), prof('oldB', 'b')];
    W.vault = { 'cred:old1': 'x', 'suburl:a': a.url, 'suburlfb:a': 'x' };
    await W.removeSub('a', [prof('old1', 'a')]);
    ok(W.store.subscriptions.map((s) => s.id).join() === 'b' &&
       W.store.profiles.map((p) => p.id).join() === 'oldB' &&
       !W.vault['cred:old1'] && !W.vault['suburl:a'] &&
       !W.vault['suburlfb:a'] && W.removeRegistryCalls.length === 0,
      'SA-6a (NEG) store-only Remove completes, no registry call, keys deleted');
  }
  {
    const W = makeWorld(appSrc);
    W.store.profiles = [prof('old1', 'a'), prof('m1')];
    W.registry = [{ id: 'a', name: 'a', builtin: false }];
    W.members = { a: [prof('old1', 'a')] };
    W.vault = { 'cred:old1': 'x', 'suburl:a': 'https://example.invalid/a' };
    await W.removeSub('a', [prof('old1', 'a')]);
    ok(W.registry.length === 0 && !W.members.a &&
       W.store.profiles.map((p) => p.id).join() === 'm1' &&
       !W.vault['suburl:a'],
      'SA-6b (NEG) registry-only Remove drops registry + members + profiles');
  }

  /* SA-7 sibling: Remove landing during
   * syncSubsProfilesToStore's own persist await — the
   * quota loop re-reads membership/registry, so no
   * record is recreated and the RA snapshot filter
   * keeps the fresh profiles off disk. */
  {
    const W = makeWorld(appSrc, { holdVaultOnce: true });
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('old1', 'a')];
    W.registry = [{ id: 'a', name: 'a', builtin: false }];
    W.members = { a: [prof('fresh1', 'a')] };
    W.groups = [{ id: 'a', updatedAt: Date.now(),
      quota: { total: 100 }, quotaAt: Date.now() }];
    W.vault = { 'cred:old1': 'x', 'suburl:a': a.url };
    const syncing = W.api.syncSubsProfilesToStore();
    await sleep(20);
    ok(W.vaultHolds.length === 1 &&
       W.store.profiles.map((p) => p.id).join() === 'fresh1',
      'SA-7a sync persist held with fresh profiles assigned');
    const removing = W.removeSub('a', [prof('fresh1', 'a')]);
    await sleep(20);
    W.vaultHolds[0].resolve();
    await syncing;
    await removing;
    ok(W.store.subscriptions.length === 0 &&
       !W.store.profiles.some((p) => p.subId === 'a') &&
       !(W.disk.profiles || []).some((p) => p.subId === 'a') &&
       (W.disk.subscriptions || []).length === 0 &&
       W.registry.length === 0 && !W.vault['cred:fresh1'],
      'SA-7 delete during sync persist: no quota record recreation, disk clean',
      'subs=' + W.store.subscriptions.map((s) => s.id).join() +
      ' diskProfiles=' + (W.disk.profiles || []).map((p) => p.id).join());
  }

  /* SA-8 genuine NEG: declined confirm removes nothing
   * (membership-first must not run before confirm). */
  {
    const W = makeWorld(appSrc, { confirm: false });
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('old1', 'a')];
    W.registry = [{ id: 'a', name: 'a', builtin: false }];
    await W.removeSub('a', [prof('old1', 'a')]);
    ok(W.store.subscriptions.includes(a) &&
       W.store.profiles.length === 1 && W.registry.length === 1,
      'SA-8 (NEG) declined confirm: record, profiles, registry untouched');
  }

  /* SA-9 genuine NEG: re-adding the same URL after a
   * completed Remove works (no tombstone). */
  {
    const W = makeWorld(appSrc);
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('old1', 'a')];
    W.registry = [{ id: 'a', name: 'a', builtin: false }];
    await W.removeSub('a', [prof('old1', 'a')]);
    const note = await W.api.importSubscription(a.url);
    ok(/2 config\(s\) imported/.test(note) &&
       W.store.subscriptions.length === 1 &&
       W.store.subscriptions[0] !== a &&
       W.store.profiles.length === 2,
      'SA-9 (NEG) re-add same URL after Remove imports fresh', 'note=' + note);
  }

  /* SA-10 MUTATION: record removal moved back after the
   * credential loop — SA-1 resurrects orphans. */
  {
    const mutated = appSrc
      .replace('        store.subscriptions = (store.subscriptions || []).filter(x => x.id !== subId);\n', '')
      .replace("        await vaultDeleteMany(['suburl:' + subId, 'suburlfb:' + subId]).catch(() => {});",
        '        store.subscriptions = (store.subscriptions || []).filter(x => x.id !== subId);\n' +
        "        await vaultDeleteMany(['suburl:' + subId, 'suburlfb:' + subId]).catch(() => {});");
    ok(mutated !== appSrc, 'SA-10a harness: record-last mutation applied');
    const W = makeWorld(mutated, { holdFetch: true, holdDeleteCred: true });
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('old1', 'a'), prof('old2', 'a')];
    W.registry = [{ id: 'a', name: 'a', builtin: false }];
    const run = W.api.importSubscription(a.url, a);
    await sleep(20);
    const removing = W.removeSub('a', W.store.profiles.slice());
    await sleep(20);
    W.fetchHolds[0].resolve();
    await run;
    await W.drainDeleteCred();
    await removing;
    ok(W.store.profiles.some((p) => p.subId === 'a') &&
       (W.disk.profiles || []).some((p) => p.subId === 'a') &&
       !!W.vault['cred:n1'] && W.store.subscriptions.length === 0,
      'SA-10 (MUTATION) record removed last: orphans + credentials resurrect — SA-1 bites',
      'profiles=' + W.store.profiles.map((p) => p.id).join());
  }

  /* SA-11 MUTATION: registry wiring removed — the
   * registry entry survives Remove (SA-6b bites). */
  {
    const mutated = appSrc.replace(
      'try { regS.removeSubscription(subId); } catch {}', '');
    ok(mutated !== appSrc, 'SA-11a harness: registry-wiring mutation applied');
    const W = makeWorld(mutated);
    W.store.profiles = [prof('old1', 'a')];
    W.registry = [{ id: 'a', name: 'a', builtin: false }];
    W.members = { a: [prof('old1', 'a')] };
    await W.removeSub('a', [prof('old1', 'a')]);
    ok(W.registry.length === 1 && !!W.members.a,
      'SA-11 (MUTATION) no registry wiring: entry + members survive Remove — SA-6b bites');
  }

  /* SA-12 MUTATION: both sync membership checks removed
   * — SA-3 resurrects profiles + quota record. */
  {
    const mutated = appSrc
      .split('    if (!syncableSub(sub)) continue;\n').join('')
      .split('    if (!syncableSub(sub)) continue; // ADV14-2: no record recreation for a removed sub\n').join('');
    ok(mutated !== appSrc && !mutated.includes('if (!syncableSub(sub)) continue;'),
      'SA-12a harness: sync-check mutation applied');
    const W = makeWorld(mutated);
    W.store.profiles = [prof('m1')];
    W.registry = [{ id: 'a', name: 'a', builtin: false }];
    W.freshBySub = { a: [prof('fresh1', 'a')] };
    W.groups = [{ id: 'a', updatedAt: Date.now(),
      quota: { total: 100 }, quotaAt: Date.now() }];
    await W.S.updateAllSubscriptions();
    await W.api.syncSubsProfilesToStore();
    ok(W.store.profiles.some((p) => p.subId === 'a') &&
       W.store.subscriptions.some((s) => s.id === 'a') &&
       !!W.vault['cred:fresh1'],
      'SA-12 (MUTATION) no sync membership check: profiles + record resurrect — SA-3 bites');
  }

  /* SA-13 MUTATION per loop: quota check alone removed
   * recreates only the record; profile check alone
   * removed resurrects only the profiles. */
  {
    const mutated = appSrc.replace(
      '    if (!syncableSub(sub)) continue; // ADV14-2: no record recreation for a removed sub\n', '');
    ok(mutated !== appSrc, 'SA-13a harness: quota-check mutation applied');
    const W = makeWorld(mutated);
    W.registry = [{ id: 'a', name: 'a', builtin: false }];
    W.freshBySub = { a: [prof('fresh1', 'a')] };
    W.groups = [{ id: 'a', updatedAt: Date.now(),
      quota: { total: 100 }, quotaAt: Date.now() }];
    await W.S.updateAllSubscriptions();
    await W.api.syncSubsProfilesToStore();
    ok(W.store.subscriptions.some((s) => s.id === 'a') &&
       !W.store.profiles.some((p) => p.subId === 'a'),
      'SA-13b (MUTATION) quota check removed: record recreated alone — SA-3 bites');
  }
  {
    const mutated = appSrc.replace(
      '    if (!syncableSub(sub)) continue;\n', '');
    ok(mutated !== appSrc, 'SA-13c harness: profile-check mutation applied');
    const W = makeWorld(mutated);
    W.registry = [{ id: 'a', name: 'a', builtin: false }];
    W.freshBySub = { a: [prof('fresh1', 'a')] };
    W.groups = [{ id: 'a', updatedAt: Date.now(),
      quota: { total: 100 }, quotaAt: Date.now() }];
    await W.S.updateAllSubscriptions();
    await W.api.syncSubsProfilesToStore();
    ok(W.store.profiles.some((p) => p.subId === 'a') &&
       !W.store.subscriptions.some((s) => s.id === 'a'),
      'SA-13d (MUTATION) profile check removed: profiles resurrect alone — SA-3 bites');
  }

  console.log('\n' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
