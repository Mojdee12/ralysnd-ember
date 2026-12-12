'use strict';
/* BUILD 2067 fix round UA — adversarial round-16
 * ADV16-1 (Medium): a group-only profile (!subId,
 * group === a registry sub's name — legacy shape or a
 * manual group named DarkPX/Ermao) adopted by
 * hydrateFromStore as a registry member duplicated on
 * every failed Update-all (+1 each, persisted,
 * self-amplifying after restart), and Delete filtered
 * by id so removing one duplicate row destroyed every
 * copy + its credential.
 *
 * Fix: dedupe keep by profile id (first wins, identity
 * too for id-less adopted refs) and exclude member ids
 * already kept in syncSubsProfilesToStore; hydrate
 * adoption dedupes by id across subscriptions;
 * syncOneSubToStore dedupes + live-id credential guard;
 * Delete removes one occurrence (credential/member/
 * selection only when no same-id copy remains, member
 * forgotten so a failed Update-all cannot resurrect
 * it); Remove-subscription / import-refetch credential
 * loops spare same-id copies outside the sub; paint
 * fallback dedupes its adoption shape.
 *
 * Method: REAL regions extracted verbatim from app.js
 * (persists, both syncs, removeOneProfile) under stub
 * vault/registry, plus the REAL v2ray-subs module for
 * hydrate/forget. Mutations remove each mechanism
 * alone and reproduce its exact shape.
 * Run: node electron/tools/build2067-ua-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const appSrc = fs.readFileSync(
  path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8')
  .replace(/\r\n/g, '\n');
const subsSrc = fs.readFileSync(
  path.join(__dirname, '..', 'renderer', 'v2ray-subs.js'), 'utf8')
  .replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name +
    (!cond && extra !== undefined ? ' :: ' + extra : ''));
  if (!cond) fails++;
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
  sliceOf(src, 'async function deleteProfileCredentials',
    'async function deleteManyProfileCredentials') +
  sliceOf(src, 'async function deleteManyProfileCredentials',
    '/* BUILD 2062 (B-3) FIX-ROUND-1 (C-1): boot') +
  sliceOf(src, 'function profileIdentityKey(p)',
    '/* BUILD 2067 fix ADV10-2') +
  sliceOf(src, 'function normalizeSubscription',
    'async function fetchSubscriptionBody') +
  sliceOf(src, 'async function persistSubscriptions()',
    '/* Resolve a subscription') +
  sliceOf(src, 'async function syncOneSubToStore',
    'async function autoUpdateOneSubscription');

const prof = (id, opts) => ({ id, name: id, engine: 'v2ray',
  protocol: 'vless', address: 'de.example.net', port: 443,
  uuid: 'uuid-' + id, ...(opts || {}) });
const groupOnly = (id) => prof(id, { group: 'DarkPX' });

function makeWorld(src) {
  const W = { vault: {}, disk: {}, errors: [], registry: [],
    members: {}, groups: [], forgotten: [] };
  W.store = { profiles: [], subscriptions: [], selectedProfileId: null };
  const S = {
    allSubscriptions: () => W.registry.map((s) => ({ ...s })),
    findSubscription: (id) =>
      W.registry.find((s) => s.id === id) || null,
    /* Copies, not refs: the fix must be id-based, not
     * identity-based (disk copies after a restart are
     * distinct objects with the same id). */
    profilesOf: (id) => (W.members[id] || []).map((p) => ({ ...p })),
    subscriptionGroups: () => W.groups,
    forgetProfile: (id) => {
      W.forgotten.push(id);
      for (const k of Object.keys(W.members)) {
        W.members[k] = W.members[k].filter((p) => p.id !== id);
      }
    },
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
      pickSubscriptionQuota: () => ({ source: 'none', quota: null, at: 0 }),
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
    '\nthis.__api = { syncSubsProfilesToStore, syncOneSubToStore,' +
    ' removeOneProfile, dedupeProfilesById };', ctx);
  W.api = ctx.__api;
  W.ids = () => W.store.profiles.map((p) => p.id).join(',');
  W.diskIds = () => (W.disk.profiles || []).map((p) => p.id).join(',');
  return W;
}

function loadSubs(src) {
  const sandbox = {
    console, URL, URLSearchParams, TextDecoder, TextEncoder,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    setTimeout, clearTimeout,
    localStorage: { getItem: () => null, setItem: () => {},
      removeItem: () => {} },
    __emberSettings: {}, navigator: {},
    document: { createElement: () => ({ select: () => {} }),
      body: { appendChild: () => {}, removeChild: () => {} },
      execCommand: () => true },
  };
  sandbox.window = sandbox;
  const pctx = vm.createContext({ ...sandbox });
  pctx.window = pctx;
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..',
    'renderer', 'profiles.js'), 'utf8'), pctx);
  sandbox.EmberProfiles = pctx.EmberProfiles;
  sandbox.EmberControllers = {
    svc: async () => { throw new Error('no svc in UA locks'); },
    apiPost: async () => { throw new Error('no api in UA locks'); },
  };
  sandbox.performance = { now: () => Date.now() };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return sandbox.EmberV2raySubs;
}

(async () => {
  /* UA-0 source locks: paint adoption dedupe, import /
   * Remove credential live-copy guards, forget wiring. */
  {
    ok(appSrc.includes('const mine = dedupeProfilesById(persistedProfiles.filter'),
      'UA-0a paint fallback dedupes its adoption shape');
    ok((appSrc.match(/same-id copy outside this/g) || []).length === 2,
      'UA-0b import-refetch + Remove-subscription spare same-id copies');
    ok(subsSrc.includes('forgetProfile: forgetProfile,') &&
       appSrc.includes('await removeOneProfile(p);'),
      'UA-0c forgetProfile exported, Delete routes through removeOneProfile');
  }

  /* UA-1 ADV16-1 exact (round-16 P2): one group-only
   * DarkPX profile + solo, failed fetch (members are
   * the hydrated adopted profile). Three Update-all
   * syncs: no growth on store or disk, credential and
   * selection intact. */
  {
    const W = makeWorld(appSrc);
    W.store.profiles = [groupOnly('leg1'), prof('solo')];
    W.store.selectedProfileId = 'leg1';
    W.registry = [{ id: 'builtin-darkpx', name: 'DarkPX', builtin: true }];
    W.members = { 'builtin-darkpx': [groupOnly('leg1')] };
    W.vault = { 'cred:leg1': 'x', 'cred:solo': 'x' };
    let added = -1;
    for (let i = 0; i < 3; i++) added = await W.api.syncSubsProfilesToStore();
    ok(added === 0 && W.ids() === 'leg1,solo' &&
       W.diskIds() === 'leg1,solo' &&
       JSON.parse(W.vault['cred:leg1']).uuid === 'uuid-leg1' &&
       W.store.selectedProfileId === 'leg1',
      'UA-1 (ADV16-1) failed Update-all x3: group-only profile never duplicates',
      'ids=' + W.ids() + ' disk=' + W.diskIds() + ' added=' + added);
  }

  /* UA-2 pre-existing damage heals: a store already
   * holding duplicate copies (pre-fix growth) plus
   * members holding every copy collapses to one on
   * the next sync, disk included. */
  {
    const W = makeWorld(appSrc);
    W.store.profiles = [groupOnly('leg1'), groupOnly('leg1'),
      prof('solo'), groupOnly('leg1')];
    W.registry = [{ id: 'builtin-darkpx', name: 'DarkPX', builtin: true }];
    W.members = { 'builtin-darkpx':
      [groupOnly('leg1'), groupOnly('leg1'), groupOnly('leg1')] };
    W.vault = { 'cred:leg1': 'x', 'cred:solo': 'x' };
    await W.api.syncSubsProfilesToStore();
    ok(W.ids() === 'leg1,solo' && W.diskIds() === 'leg1,solo' &&
       !!W.vault['cred:leg1'],
      'UA-2 pre-existing duplicate copies heal to one on sync',
      'ids=' + W.ids() + ' disk=' + W.diskIds());
  }

  /* UA-3 genuine NEG: successful fetch stays stable
   * (round-16 P2b) — the group-only legacy/manual
   * profile is the user's config and is NOT deleted,
   * fresh members land once, the replaced subId
   * member's credential is collected, and a repeat
   * sync does not grow anything. Distinct id-less
   * profiles are never collapsed. */
  {
    const W = makeWorld(appSrc);
    const noId1 = prof('', { name: 'noid1' });
    const noId2 = prof('', { name: 'noid2' });
    W.store.profiles = [groupOnly('leg1'),
      prof('oldB', { subId: 'builtin-darkpx', group: 'DarkPX' }),
      noId1, noId2];
    W.registry = [{ id: 'builtin-darkpx', name: 'DarkPX', builtin: true }];
    W.members = { 'builtin-darkpx': [
      prof('bf1', { subId: 'builtin-darkpx', group: 'DarkPX' }),
      prof('bf2', { subId: 'builtin-darkpx', group: 'DarkPX' })] };
    W.vault = { 'cred:leg1': 'x', 'cred:oldB': 'x' };
    const added = await W.api.syncSubsProfilesToStore();
    const first = W.ids();
    await W.api.syncSubsProfilesToStore();
    ok(added === 2 && first === 'leg1,,,bf1,bf2' &&
       W.ids() === first && W.diskIds() === first &&
       !!W.vault['cred:leg1'] && !!W.vault['cred:bf1'] &&
       !W.vault['cred:oldB'] &&
       W.store.profiles.filter((p) => !p.id).length === 2,
      'UA-3 (NEG) successful fetch: legacy kept once, fresh once, stable, id-less distinct kept',
      'ids=' + W.ids() + ' disk=' + W.diskIds());
  }

  /* UA-4 hydrate (real module): duplicate store copies
   * adopt once; a second registry sub sharing the
   * DarkPX group name does not adopt the same id
   * again; forgetProfile removes the member so a
   * later sync cannot resurrect a deleted profile. */
  {
    const S = loadSubs(subsSrc);
    await S.addSubscription('DarkPX', 'https://example.invalid/darkpx-clone');
    const storeProfiles = [groupOnly('leg1'), groupOnly('leg1'),
      groupOnly('leg1'), prof('solo')];
    const hydrated = S.hydrateFromStore(storeProfiles, []);
    const dark = S.profilesOf('builtin-darkpx').map((p) => p.id).join(',');
    const clone = S.allSubscriptions()
      .find((s) => !s.builtin && s.name === 'DarkPX');
    const cloneMembers = clone ? S.profilesOf(clone.id).length : -1;
    const forgot = S.forgetProfile('leg1');
    ok(hydrated === 1 && dark === 'leg1' && cloneMembers === 0 &&
       forgot === 1 && S.profilesOf('builtin-darkpx').length === 0,
      'UA-4 hydrate adopts duplicate copies once, cross-sub once, forget removes member',
      'hydrated=' + hydrated + ' dark=' + dark +
      ' clone=' + cloneMembers + ' forgot=' + forgot);
  }

  /* UA-5 syncOne sibling: adopted group-only member
   * is not concatenated again, replaced member's
   * credential collected, adopted credential kept.
   * UA-5b: a same-id surviving member keeps its
   * credential (live-id guard). */
  {
    const W = makeWorld(appSrc);
    W.store.profiles = [groupOnly('leg1'),
      prof('old1', { subId: 'builtin-darkpx', group: 'DarkPX' }),
      prof('solo')];
    W.members = { 'builtin-darkpx': [groupOnly('leg1'),
      prof('fresh1', { subId: 'builtin-darkpx', group: 'DarkPX' })] };
    W.vault = { 'cred:leg1': 'x', 'cred:old1': 'x', 'cred:solo': 'x' };
    await W.api.syncOneSubToStore('builtin-darkpx');
    ok(W.ids() === 'leg1,solo,fresh1' &&
       W.diskIds() === 'leg1,solo,fresh1' &&
       !!W.vault['cred:leg1'] && !W.vault['cred:old1'],
      'UA-5 syncOne: adopted member not duplicated, replaced cred collected',
      'ids=' + W.ids());
    const W2 = makeWorld(appSrc);
    W2.store.profiles = [prof('h1', { subId: 'b', group: 'b' })];
    W2.members = { b: [prof('h1', { subId: 'b', group: 'b' })] };
    W2.vault = { 'cred:h1': 'x' };
    await W2.api.syncOneSubToStore('b');
    ok(W2.ids() === 'h1' &&
       JSON.parse(W2.vault['cred:h1']).uuid === 'uuid-h1',
      'UA-5b syncOne: same-id survivor keeps credential',
      'ids=' + W2.ids() + ' vault=' + Object.keys(W2.vault).join(','));
  }

  /* UA-6 Delete one occurrence: with duplicate copies
   * present, deleting one row leaves the other copy,
   * its credential and the selection; deleting the
   * last copy deletes credential + member and
   * reselects. */
  {
    const W = makeWorld(appSrc);
    const first = groupOnly('leg1'), copy = groupOnly('leg1');
    W.store.profiles = [first, copy, prof('solo')];
    W.store.selectedProfileId = 'leg1';
    W.members = { 'builtin-darkpx': [groupOnly('leg1')] };
    W.vault = { 'cred:leg1': 'x', 'cred:solo': 'x' };
    await W.api.removeOneProfile(first);
    const midOk = W.ids() === 'leg1,solo' &&
      W.store.profiles[0] === copy &&
      !!W.vault['cred:leg1'] && W.forgotten.length === 0 &&
      W.store.selectedProfileId === 'leg1';
    await W.api.removeOneProfile(copy);
    ok(midOk && W.ids() === 'solo' && W.diskIds() === 'solo' &&
       !W.vault['cred:leg1'] && W.forgotten.join(',') === 'leg1' &&
       W.members['builtin-darkpx'].length === 0 &&
       W.store.selectedProfileId === 'solo',
      'UA-6 Delete removes one duplicate copy; last copy takes cred + member',
      'ids=' + W.ids() + ' forgotten=' + W.forgotten.join(','));
  }

  /* UA-7 MUTATION: member-id exclusion removed —
   * UA-1 duplicates again (+1 per failed sync). */
  {
    const mutated = appSrc.replace(
      'if (!p || keptRefs.has(p) || (p.id && keptIds.has(p.id))) continue; // ADV16-1',
      'if (!p) continue;');
    ok(mutated !== appSrc, 'UA-7a harness: member-exclusion mutation applied');
    const W = makeWorld(mutated);
    W.store.profiles = [groupOnly('leg1'), prof('solo')];
    W.registry = [{ id: 'builtin-darkpx', name: 'DarkPX', builtin: true }];
    W.members = { 'builtin-darkpx': [groupOnly('leg1')] };
    await W.api.syncSubsProfilesToStore();
    await W.api.syncSubsProfilesToStore();
    ok(W.ids() === 'leg1,solo,leg1',
      'UA-7 (MUTATION) no member exclusion: duplicate returns — UA-1 bites',
      'ids=' + W.ids());
  }

  /* UA-8 MUTATION: dedupeProfilesById neutralised —
   * pre-existing copies (UA-2) no longer heal. */
  {
    const mutated = appSrc.replace(
      'function dedupeProfilesById(list) {',
      'function dedupeProfilesById(list) { return (list || []).filter(Boolean); // MUT\n  if (false) {')
      .replace('  return out;\n}\nasync function syncSubsProfilesToStore()',
        '  return out;\n  }\n}\nasync function syncSubsProfilesToStore()');
    ok(mutated !== appSrc, 'UA-8a harness: dedupe mutation applied');
    const W = makeWorld(mutated);
    W.store.profiles = [groupOnly('leg1'), groupOnly('leg1'), prof('solo')];
    W.registry = [{ id: 'builtin-darkpx', name: 'DarkPX', builtin: true }];
    W.members = { 'builtin-darkpx': [groupOnly('leg1')] };
    await W.api.syncSubsProfilesToStore();
    ok(W.ids() === 'leg1,leg1,solo',
      'UA-8 (MUTATION) no keep dedupe: pre-existing copies persist — UA-2 bites',
      'ids=' + W.ids());
  }

  /* UA-9 MUTATION: hydrate adoption dedupe removed —
   * every duplicate copy adopts again (UA-4). */
  {
    const mutated = subsSrc.replace(
      'if (!p || adoptedRefs.has(p) || (p.id && adoptedIds.has(p.id))) return false;',
      'if (!p) return false;');
    ok(mutated !== subsSrc, 'UA-9a harness: hydrate-dedupe mutation applied');
    const S = loadSubs(mutated);
    const hydrated = S.hydrateFromStore(
      [groupOnly('leg1'), groupOnly('leg1'), groupOnly('leg1')], []);
    ok(hydrated === 3 &&
       S.profilesOf('builtin-darkpx').length === 3,
      'UA-9 (MUTATION) no hydrate dedupe: copies adopt again — UA-4 bites',
      'hydrated=' + hydrated);
  }

  /* UA-10 MUTATION: Delete back to filter-by-id —
   * one Delete destroys every copy + credential
   * (UA-6). */
  {
    const mutated = appSrc.replace('list.splice(idx, 1);',
      'list.splice(0, list.length, ' +
      '...list.filter(x => x && x.id !== p.id));');
    ok(mutated !== appSrc, 'UA-10a harness: delete-by-id mutation applied');
    const W = makeWorld(mutated);
    const first = groupOnly('leg1');
    W.store.profiles = [first, groupOnly('leg1'), prof('solo')];
    W.vault = { 'cred:leg1': 'x', 'cred:solo': 'x' };
    await W.api.removeOneProfile(first);
    ok(W.ids() === 'solo' && !W.vault['cred:leg1'],
      'UA-10 (MUTATION) delete-by-id destroys all copies + cred — UA-6 bites',
      'ids=' + W.ids());
  }

  /* UA-11 MUTATION: syncOne live-id guard removed —
   * the same-id survivor is stripped (UA-5b). */
  {
    const mutated = appSrc.replace(
      '.filter(x => x.id && !liveIds.has(x.id)).map(x => x.id))];',
      '.filter(x => x.id).map(x => x.id))];');
    ok(mutated !== appSrc, 'UA-11a harness: syncOne-guard mutation applied');
    const W = makeWorld(mutated);
    W.store.profiles = [prof('h1', { subId: 'b', group: 'b' })];
    W.members = { b: [prof('h1', { subId: 'b', group: 'b' })] };
    W.vault = { 'cred:h1': 'x' };
    await W.api.syncOneSubToStore('b');
    ok(W.ids() === 'h1' && !W.vault['cred:h1'],
      'UA-11 (MUTATION) no syncOne live guard: survivor credential-less — UA-5b bites',
      'ids=' + W.ids());
  }

  console.log('\n' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
