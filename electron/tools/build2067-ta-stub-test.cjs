'use strict';
/* BUILD 2067 fix round TA — adversarial round-15
 * ADV15-1 (High): manual Update-all destroyed every
 * store-only imported subscription's profiles + vault
 * credentials, and a failed registry fetch left its
 * hydrated same-id survivors credential-less.
 *
 * Fix (syncSubsProfilesToStore keep/drop only):
 * store-only subs (store record, no registry entry)
 * are preserved verbatim in keep, and the credential
 * bulk-delete is computed after the persist against
 * the current store — only an old subId profile whose
 * id is no longer live loses its cred:* entry.
 *
 * Method: REAL regions extracted verbatim from app.js
 * (both persists, syncSubsProfilesToStore, the real
 * deleteManyProfileCredentials) under stub
 * vault/registry. Mutations remove each mechanism
 * alone and reproduce its exact shape.
 * Run: node electron/tools/build2067-ta-stub-test.cjs */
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
  sliceOf(src, 'async function deleteManyProfileCredentials',
    '/* BUILD 2062 (B-3) FIX-ROUND-1 (C-1): boot') +
  sliceOf(src, 'function profileIdentityKey(p)',
    '/* BUILD 2067 fix ADV10-2') +
  sliceOf(src, 'function normalizeSubscription',
    'async function fetchSubscriptionBody') +
  sliceOf(src, 'async function persistSubscriptions()',
    '/* Resolve a subscription');

const prof = (id, subId, name) => ({ id, name: name || id,
  engine: 'v2ray', protocol: 'vless',
  address: 'de.example.net', port: 443,
  uuid: 'uuid-' + id, ...(subId ? { subId, group: subId } : {}) });
const subRec = (id) => ({ id, name: id, updatedAt: 0, pin: '',
  hwid: '', autoUpdate: false, lastFetchedAt: 0,
  url: 'https://example.invalid/' + id + '?token=t' });

function makeWorld(src, opts) {
  const o = opts || {};
  const W = { vault: {}, disk: {}, errors: [], registry: [],
    members: {}, groups: [], vaultHolds: [] };
  W.store = { profiles: [], subscriptions: [], selectedProfileId: null };
  const S = {
    allSubscriptions: () => W.registry.map((s) => ({ ...s })),
    findSubscription: (id) =>
      W.registry.find((s) => s.id === id) || null,
    /* Real profilesOf: slice of the member list. Copies
     * here prove the fix is id-based, not identity-based
     * (hydrated members are the same objects in the app,
     * fresh parses are new objects with fresh ids). */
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
    vaultedValues: new Map(),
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
    secretsDelete: async (key) => { delete W.vault[key]; },
  });
  vm.runInContext(region(src) +
    '\nthis.__api = { syncSubsProfilesToStore, persistProfiles };', ctx);
  W.api = ctx.__api;
  W.ids = () => W.store.profiles.map((p) => p.id).join(',');
  W.diskIds = () => (W.disk.profiles || []).map((p) => p.id).join(',');
  return W;
}

(async () => {
  /* TA-0 source locks: store-only keep predicate, drop
   * set after the persist with the live-id exclusion,
   * ADV14-2 membership checks untouched. */
  {
    const sync = sliceOf(appSrc,
      'async function syncSubsProfilesToStore()',
      '/* BUILD 2067 fix ADV10-2');
    ok(sync.includes('storeSubIds.has(p.subId) && !registryIds.has(p.subId)'),
      'TA-0a sync keeps store-only (record, no registry) profiles');
    const persistAt = sync.indexOf('await persistProfiles();');
    const dropAt = sync.indexOf('const droppedIds');
    ok(persistAt >= 0 && dropAt > persistAt &&
       sync.includes('p.subId && !liveIds.has(p.id)'),
      'TA-0b credential drop set computed after persist, live ids excluded');
    ok((appSrc.match(/if \(!syncableSub\(sub\)\) continue;/g) || [])
        .length === 2,
      'TA-0c ADV14-2 membership check still in profile + quota loops');
  }

  /* TA-1 ADV15-1 exact (round-15 P1/P5): store-only
   * imported sub (2 profiles) + solo + built-in fresh.
   * Update-all sync must preserve the imported profiles
   * AND their credentials, keep the selection on the
   * imported pick, and still replace the built-in's
   * old members (their creds deleted). */
  {
    const W = makeWorld(appSrc);
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('imp1', 'a'), prof('m1'),
      prof('imp2', 'a'), prof('oldB', 'builtin-darkpx')];
    W.store.selectedProfileId = 'imp2';
    W.registry = [{ id: 'builtin-darkpx', name: 'DarkPX', builtin: true }];
    W.members = { 'builtin-darkpx': [prof('bf1', 'builtin-darkpx')] };
    W.vault = { 'cred:imp1': 'x', 'cred:imp2': 'x', 'cred:m1': 'x',
      'cred:oldB': 'x', 'suburl:a': a.url };
    const added = await W.api.syncSubsProfilesToStore();
    ok(added === 1 && W.ids() === 'imp1,m1,imp2,bf1' &&
       W.diskIds() === 'imp1,m1,imp2,bf1' &&
       !!W.vault['cred:imp1'] && !!W.vault['cred:imp2'] &&
       !!W.vault['cred:m1'] && !!W.vault['cred:bf1'] &&
       !W.vault['cred:oldB'] && W.vault['suburl:a'] === a.url &&
       W.store.selectedProfileId === 'imp2' &&
       W.store.subscriptions.includes(a),
      'TA-1 (ADV15-1) Update-all preserves store-only profiles + creds + selection',
      'ids=' + W.ids() + ' disk=' + W.diskIds() +
      ' vault=' + Object.keys(W.vault).join(',') +
      ' sel=' + W.store.selectedProfileId);
  }

  /* TA-2 ADV15-1 failed-fetch variant (round-15 P2):
   * registry fetch failed, members are the hydrated
   * same-id profiles. They survive the sync, so their
   * credentials must survive too — disk form carries
   * only credRef, the vault must still hold the secret
   * a restart rehydrates from. */
  {
    const W = makeWorld(appSrc);
    const b = subRec('b');
    W.store.subscriptions = [b];
    W.store.profiles = [prof('h1', 'b'), prof('h2', 'b'), prof('m1')];
    W.store.selectedProfileId = 'h1';
    W.registry = [{ id: 'b', name: 'b', builtin: false }];
    W.members = { b: [prof('h1', 'b'), prof('h2', 'b')] };
    W.groups = [{ id: 'b', updatedAt: 1000, error: 'fetch failed',
      quota: null, quotaAt: 1000, quotaStale: true }];
    W.vault = { 'cred:h1': 'x', 'cred:h2': 'x', 'cred:m1': 'x',
      'suburl:b': b.url };
    const added = await W.api.syncSubsProfilesToStore();
    const diskH1 = (W.disk.profiles || []).find((p) => p.id === 'h1');
    ok(added === 2 && W.ids() === 'm1,h1,h2' &&
       W.diskIds() === 'm1,h1,h2' &&
       diskH1 && !diskH1.uuid && diskH1.credRef === 'cred:h1' &&
       JSON.parse(W.vault['cred:h1']).uuid === 'uuid-h1' &&
       JSON.parse(W.vault['cred:h2']).uuid === 'uuid-h2' &&
       W.store.selectedProfileId === 'h1',
      'TA-2 (ADV15-1 failed fetch) hydrated survivors keep credentials across restart',
      'ids=' + W.ids() + ' vault=' + Object.keys(W.vault).join(','));
  }

  /* TA-3 genuine NEG: a successful registry refresh
   * still replaces that sub's old members and deletes
   * their credentials — preservation is store-only
   * scoped, not keep-everything — and the selection
   * follows the fresh profile by identity. */
  {
    const W = makeWorld(appSrc);
    const a = subRec('a'), c = subRec('c');
    W.store.subscriptions = [a, c];
    W.store.profiles = [prof('old1', 'a', 'DE-1'), prof('c1', 'c')];
    W.store.selectedProfileId = 'old1';
    W.registry = [{ id: 'a', name: 'a', builtin: false }];
    W.members = { a: [prof('fresh1', 'a', 'DE-1')] };
    W.vault = { 'cred:old1': 'x', 'cred:c1': 'x' };
    const added = await W.api.syncSubsProfilesToStore();
    ok(added === 1 && W.ids() === 'c1,fresh1' &&
       !W.vault['cred:old1'] && !!W.vault['cred:fresh1'] &&
       !!W.vault['cred:c1'] &&
       W.store.selectedProfileId === 'fresh1',
      'TA-3 (NEG) fresh registry refresh replaces old + creds, selection follows identity',
      'ids=' + W.ids() + ' sel=' + W.store.selectedProfileId);
  }

  /* TA-4 genuine NEG: orphans still drop. A subId with
   * no record and no registry entry, and a removed
   * registry sub (ADV14-2, fresh members present), are
   * cleaned with their credentials; solo + store-only
   * survive beside them. */
  {
    const W = makeWorld(appSrc);
    const c = subRec('c');
    W.store.subscriptions = [c];
    W.store.profiles = [prof('orphan1', 'gone'), prof('oldR', 'r'),
      prof('c1', 'c'), prof('m1')];
    W.registry = [{ id: 'r', name: 'r', builtin: false }];
    W.members = { r: [prof('freshR', 'r')] };
    W.groups = [{ id: 'r', updatedAt: Date.now(),
      quota: { total: 100 }, quotaAt: Date.now() }];
    W.vault = { 'cred:orphan1': 'x', 'cred:oldR': 'x',
      'cred:c1': 'x', 'cred:m1': 'x' };
    const added = await W.api.syncSubsProfilesToStore();
    ok(added === 0 && W.ids() === 'c1,m1' &&
       !W.vault['cred:orphan1'] && !W.vault['cred:oldR'] &&
       !W.vault['cred:freshR'] && !!W.vault['cred:c1'] &&
       W.store.subscriptions.length === 1,
      'TA-4 (NEG) orphan + removed-registry profiles/creds still cleaned, no resurrection',
      'ids=' + W.ids() + ' subs=' + W.store.subscriptions.map((s) => s.id).join(','));
  }

  /* TA-5 variant: store-only sub Removed during the
   * sync persist await (membership filtered
   * synchronously, ADV14-1 shape). The sync must not
   * resurrect its profiles on disk and its credentials
   * must end deleted, not spared by the keep snapshot. */
  {
    const W = makeWorld(appSrc, { holdVaultOnce: true });
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('imp1', 'a'), prof('m1')];
    W.registry = [{ id: 'builtin-darkpx', name: 'DarkPX', builtin: true }];
    W.members = { 'builtin-darkpx': [prof('bf1', 'builtin-darkpx')] };
    W.vault = { 'cred:imp1': 'x', 'cred:m1': 'x', 'suburl:a': a.url };
    const syncing = W.api.syncSubsProfilesToStore();
    await sleep(20);
    ok(W.vaultHolds.length === 1 && W.ids() === 'imp1,m1,bf1',
      'TA-5a sync persist held with store-only profiles kept');
    W.store.subscriptions = [];
    W.store.profiles = W.store.profiles.filter((p) => p.subId !== 'a');
    W.vaultHolds[0].resolve();
    await syncing;
    ok(!W.store.profiles.some((p) => p.subId === 'a') &&
       !(W.disk.profiles || []).some((p) => p.subId === 'a') &&
       !W.vault['cred:imp1'] && !!W.vault['cred:bf1'],
      'TA-5 Remove during sync persist: no resurrection, creds collected',
      'ids=' + W.ids() + ' disk=' + W.diskIds() +
      ' vault=' + Object.keys(W.vault).join(','));
  }

  /* TA-6 MUTATION: store-only keep removed (pre-fix
   * keep) — TA-1's imported profiles + credentials
   * are destroyed again. */
  {
    const mutated = appSrc.replace(
      '  const keep = dedupeProfilesById(oldProfiles.filter((p) => !p.subId ||\n' +
      '    (storeSubIds.has(p.subId) && !registryIds.has(p.subId))));',
      '  const keep = oldProfiles.filter((p) => !p.subId);');
    ok(mutated !== appSrc, 'TA-6a harness: store-only-keep mutation applied');
    const W = makeWorld(mutated);
    const a = subRec('a');
    W.store.subscriptions = [a];
    W.store.profiles = [prof('imp1', 'a'), prof('m1'), prof('imp2', 'a')];
    W.registry = [{ id: 'builtin-darkpx', name: 'DarkPX', builtin: true }];
    W.members = { 'builtin-darkpx': [prof('bf1', 'builtin-darkpx')] };
    W.vault = { 'cred:imp1': 'x', 'cred:imp2': 'x', 'cred:m1': 'x' };
    await W.api.syncSubsProfilesToStore();
    ok(W.ids() === 'm1,bf1' &&
       !W.vault['cred:imp1'] && !W.vault['cred:imp2'],
      'TA-6 (MUTATION) no store-only keep: imported profiles + creds destroyed — TA-1 bites',
      'ids=' + W.ids());
  }

  /* TA-7 MUTATION: live-id exclusion removed (pre-fix
   * bulk delete of every old subId id) — TA-2's
   * survivors stay in the store but lose their
   * credentials, the credential-less-after-restart
   * shape. */
  {
    const mutated = appSrc.replace(
      '.filter((p) => p.subId && !liveIds.has(p.id))',
      '.filter((p) => p.subId)');
    ok(mutated !== appSrc, 'TA-7a harness: live-id-exclusion mutation applied');
    const W = makeWorld(mutated);
    const b = subRec('b');
    W.store.subscriptions = [b];
    W.store.profiles = [prof('h1', 'b'), prof('h2', 'b'), prof('m1')];
    W.registry = [{ id: 'b', name: 'b', builtin: false }];
    W.members = { b: [prof('h1', 'b'), prof('h2', 'b')] };
    W.vault = { 'cred:h1': 'x', 'cred:h2': 'x', 'cred:m1': 'x' };
    await W.api.syncSubsProfilesToStore();
    ok(W.ids() === 'm1,h1,h2' &&
       !W.vault['cred:h1'] && !W.vault['cred:h2'] &&
       !!W.vault['cred:m1'],
      'TA-7 (MUTATION) no live-id exclusion: survivors credential-less — TA-2 bites',
      'ids=' + W.ids() + ' vault=' + Object.keys(W.vault).join(','));
  }

  console.log('\n' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
