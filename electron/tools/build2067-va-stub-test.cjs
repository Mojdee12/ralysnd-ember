'use strict';
/* BUILD 2067 fix round VA — adversarial round-17
 * ADV17-1/ADV17-2 (Low), UA siblings.
 *
 * ADV17-1: an id-less group-only profile adopted by
 * hydrateFromStore as a member survived Delete (the
 * member forget was id-only), so the next failed
 * Update-all sync pushed it back into store+disk and
 * re-vaulted its credential — undeletable while
 * fetches kept failing. Fix: forgetProfileRef removes
 * the exact deleted object from member lists,
 * unconditionally (a same-id surviving copy re-adopts
 * on the next paint instead of the card painting the
 * deleted object's stale fields); id-based forget /
 * credential / selection still run only when no
 * same-id copy remains. Sibling: swapProfileRef on
 * profile-editor save, so member entries never keep
 * referencing the pre-edit object.
 *
 * ADV17-2: builtin DarkPX + a user subscription also
 * named DarkPX + one group-only profile — hydrate
 * adopts into the builtin only, but the paint
 * fallback painted it on BOTH cards while Ping on
 * the user card measured zero members. Fix (truthful
 * one-profile-one-card, mirroring hydrate first-wins
 * rather than adopting into every same-name sub,
 * which would double-count): paint fallback dedupes
 * across groups — claimed ids seeded from live
 * groups and earlier fallback picks, group-only
 * profiles attributed to the first group with their
 * name only (covers id-less, whose live row has no
 * id to claim).
 *
 * Method: REAL app.js regions (persists, sync,
 * removeOneProfile, paint groups mapping) + REAL
 * v2ray-subs module (hydrate/forget/swap/ping).
 * Mutations remove each mechanism alone.
 * Run: node electron/tools/build2067-va-stub-test.cjs */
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
/* Real paint groups mapping: persisted fallback +
 * ADV17-2 cross-group claim, verbatim from
 * paintV2raySubs (DOM rendering after it excluded). */
const paintRegion = (src) =>
  'function paintGroups(S, store) {\n' +
  sliceOf(src, '  const persistedSubs = store.subscriptions',
    '  const picker = S.getPicker();') +
  '  return groups;\n}\n';

const prof = (id, opts) => ({ id, name: id, engine: 'v2ray',
  protocol: 'vless', address: 'de.example.net', port: 443,
  uuid: 'uuid-' + id, ...(opts || {}) });
const groupOnly = (id) => prof(id, { group: 'DarkPX' });
const idLess = (name) => prof('', { name, group: 'DarkPX' });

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
    svc: async () => { throw new Error('no svc in VA locks'); },
    apiPost: async () => { throw new Error('no api in VA locks'); },
  };
  sandbox.performance = { now: () => Date.now() };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return sandbox.EmberV2raySubs;
}

function makeWorld(src, S) {
  const W = { vault: {}, disk: {}, errors: [] };
  W.store = { profiles: [], subscriptions: [], selectedProfileId: null };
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
  vm.runInContext(region(src) + paintRegion(src) +
    '\nthis.__api = { syncSubsProfilesToStore,' +
    ' removeOneProfile, paintGroups };', ctx);
  W.api = ctx.__api;
  W.names = () => W.store.profiles.map((p) => p.name).join(',');
  W.diskNames = () => (W.disk.profiles || []).map((p) => p.name).join(',');
  return W;
}
/* Paint-only stub registry: live groups verbatim,
 * hydration already done (belt shapes). */
const paintStub = (groups) => ({
  hydrateFromStore: () => 0,
  subscriptionGroups: () => groups,
});
const liveGroup = (id, name, rows) => ({
  id, name, builtin: id.startsWith('builtin'),
  profiles: rows, updatedAt: 1, best: null,
});
const row = (id, name) => ({ id, name: name || id, protocol: 'vless',
  security: '', address: 'de.example.net', port: 443,
  ms: null, error: null, viaTunnel: false, selected: false });

(async () => {
  /* VA-0 source locks: identity forget/swap exported
   * and wired, paint claim present. */
  {
    ok(subsSrc.includes('forgetProfileRef: forgetProfileRef,') &&
       subsSrc.includes('swapProfileRef: swapProfileRef,') &&
       appSrc.includes('S.forgetProfileRef(p)') &&
       appSrc.includes('subsMod.swapProfileRef(original, edited)'),
      'VA-0a forgetProfileRef/swapProfileRef exported and wired');
    ok(appSrc.includes('paintClaimedIds') &&
       appSrc.includes('firstGroupIdByName.get(g.name) === g.id'),
      'VA-0b paint fallback claims across groups, first-name attribution');
  }

  /* VA-1 ADV17-1 exact: id-less group-only DarkPX
   * profile adopted as member, Delete, then failed
   * Update-all x2 — gone from members, store, disk,
   * credential not re-vaulted. */
  {
    const S = loadSubs(subsSrc);
    const W = makeWorld(appSrc, S);
    const leg = idLess('legNoid');
    W.store.profiles = [leg, prof('solo')];
    W.vault = { 'cred:': 'x', 'cred:solo': 'x' };
    S.hydrateFromStore(W.store.profiles, []);
    const adopted = S.profilesOf('builtin-darkpx').length;
    await W.api.removeOneProfile(leg);
    const afterDelete = W.names() + '|' + W.diskNames() + '|' +
      S.profilesOf('builtin-darkpx').length;
    await W.api.syncSubsProfilesToStore();
    await W.api.syncSubsProfilesToStore();
    ok(adopted === 1 && afterDelete === 'solo|solo|0' &&
       W.names() === 'solo' && W.diskNames() === 'solo' &&
       !('cred:' in W.vault) && !!W.vault['cred:solo'],
      'VA-1 (ADV17-1) deleted id-less adopted profile never resurrects',
      'adopted=' + adopted + ' after=' + afterDelete +
      ' names=' + W.names() + ' disk=' + W.diskNames() +
      ' vault=' + Object.keys(W.vault).join(','));
  }

  /* VA-2 genuine NEG: two distinct id-less adopted
   * profiles — deleting one leaves the other member,
   * store copy and sync stability untouched. */
  {
    const S = loadSubs(subsSrc);
    const W = makeWorld(appSrc, S);
    const a = idLess('noidA'), b = idLess('noidB');
    W.store.profiles = [a, b, prof('solo')];
    S.hydrateFromStore(W.store.profiles, []);
    await W.api.removeOneProfile(a);
    await W.api.syncSubsProfilesToStore();
    const members = S.profilesOf('builtin-darkpx');
    ok(members.length === 1 && members[0] === b &&
       W.names() === 'noidB,solo' && W.diskNames() === 'noidB,solo',
      'VA-2 (NEG) distinct id-less sibling survives delete + sync',
      'names=' + W.names() + ' members=' + members.length);
  }

  /* VA-3 genuine NEG: delete one same-id copy whose
   * object IS the member while another copy remains —
   * exact ref forgotten, credential/selection kept,
   * surviving copy re-adopts on paint, sync stable. */
  {
    const S = loadSubs(subsSrc);
    const W = makeWorld(appSrc, S);
    const first = groupOnly('leg1'), copy = groupOnly('leg1');
    W.store.profiles = [first, copy, prof('solo')];
    W.store.selectedProfileId = 'leg1';
    W.vault = { 'cred:leg1': 'x', 'cred:solo': 'x' };
    S.hydrateFromStore(W.store.profiles, []);
    const memberWasFirst = S.profilesOf('builtin-darkpx')[0] === first;
    await W.api.removeOneProfile(first);
    const midMembers = S.profilesOf('builtin-darkpx').length;
    const groups = W.api.paintGroups(S, W.store);
    const dark = groups.find((g) => g.id === 'builtin-darkpx');
    await W.api.syncSubsProfilesToStore();
    ok(memberWasFirst && midMembers === 0 &&
       S.profilesOf('builtin-darkpx')[0] === copy &&
       dark.profiles.length === 1 &&
       W.names() === 'leg1,solo' && !!W.vault['cred:leg1'] &&
       W.store.selectedProfileId === 'leg1',
      'VA-3 (NEG) one-copy delete: ref forgotten, survivor re-adopts, cred kept',
      'mid=' + midMembers + ' names=' + W.names());
  }

  /* VA-4 editor sibling: member swaps to the edited
   * copy; Delete of the edited profile then leaves
   * no pre-edit ref to resurrect on a failed sync. */
  {
    const S = loadSubs(subsSrc);
    const W = makeWorld(appSrc, S);
    const original = groupOnly('leg1');
    W.store.profiles = [original, prof('solo')];
    W.vault = { 'cred:leg1': 'x', 'cred:solo': 'x' };
    S.hydrateFromStore(W.store.profiles, []);
    const edited = { ...original, name: 'leg1-edited' };
    W.store.profiles = W.store.profiles.map(
      (p) => p.id === edited.id ? edited : p);
    const swapped = S.swapProfileRef(original, edited);
    const memberIsEdited = S.profilesOf('builtin-darkpx')[0] === edited;
    await W.api.removeOneProfile(edited);
    await W.api.syncSubsProfilesToStore();
    ok(swapped === 1 && memberIsEdited &&
       S.profilesOf('builtin-darkpx').length === 0 &&
       W.names() === 'solo' && W.diskNames() === 'solo' &&
       !W.vault['cred:leg1'],
      'VA-4 editor swap: edited member current, delete leaves no resurrection',
      'swapped=' + swapped + ' names=' + W.names());
  }

  /* VA-5 ADV17-2 exact: builtin DarkPX + user sub
   * named DarkPX + one group-only profile — paints
   * on the builtin card only; user-card Ping is the
   * honest empty note, matching its empty card. */
  {
    const S = loadSubs(subsSrc);
    const clone = await S.addSubscription(
      'DarkPX', 'https://example.invalid/darkpx-clone');
    const W = makeWorld(appSrc, S);
    W.store.profiles = [groupOnly('leg1'), prof('solo')];
    const groups = W.api.paintGroups(S, W.store);
    const dark = groups.find((g) => g.id === 'builtin-darkpx');
    const user = groups.find((g) => g.id === clone.id);
    const ping = await S.pingSubscription(clone.id);
    ok(dark.profiles.length === 1 && user.profiles.length === 0 &&
       S.profilesOf('builtin-darkpx').length === 1 &&
       S.profilesOf(clone.id).length === 0 &&
       ping.empty === true && /has no servers yet/.test(ping.note),
      'VA-5 (ADV17-2) same-name subs: profile paints once, Ping matches card',
      'dark=' + dark.profiles.length + ' user=' + user.profiles.length);
  }

  /* VA-6 ADV17-2 id-less variant + distinct NEG:
   * two distinct id-less group-only profiles paint
   * once each on the builtin, never on the clone. */
  {
    const S = loadSubs(subsSrc);
    const clone = await S.addSubscription(
      'DarkPX', 'https://example.invalid/darkpx-clone2');
    const W = makeWorld(appSrc, S);
    W.store.profiles = [idLess('noidA'), idLess('noidB')];
    const groups = W.api.paintGroups(S, W.store);
    const dark = groups.find((g) => g.id === 'builtin-darkpx');
    const user = groups.find((g) => g.id === clone.id);
    ok(dark.profiles.map((r) => r.name).join(',') === 'noidA,noidB' &&
       user.profiles.length === 0,
      'VA-6 (ADV17-2/NEG) id-less profiles paint once each, clone empty',
      'dark=' + dark.profiles.length + ' user=' + user.profiles.length);
  }

  /* VA-7 claimed-id shapes: (a) duplicate-id copies
   * split group-only vs subId=clone — hydrate adopts
   * the group-only copy into the builtin, clone card
   * stays empty (paint/ping consistent); (b) belt
   * shape, live builtin row claims the id so the
   * clone fallback cannot paint its subId copy. */
  {
    const S = loadSubs(subsSrc);
    const clone = await S.addSubscription(
      'DarkPX', 'https://example.invalid/darkpx-clone3');
    const W = makeWorld(appSrc, S);
    W.store.profiles = [groupOnly('leg1'),
      prof('leg1', { subId: clone.id, group: 'DarkPX' })];
    const groups = W.api.paintGroups(S, W.store);
    const dark = groups.find((g) => g.id === 'builtin-darkpx');
    const user = groups.find((g) => g.id === clone.id);
    const W2 = makeWorld(appSrc, paintStub([
      liveGroup('builtin-darkpx', 'DarkPX', [row('leg1')]),
      liveGroup('user-clone', 'DarkPX', []),
    ]));
    W2.store.profiles = [prof('leg1', { subId: 'user-clone', group: 'DarkPX' })];
    const g2 = W2.api.paintGroups(W2.S, W2.store);
    ok(dark.profiles.length === 1 && user.profiles.length === 0 &&
       g2[0].profiles.length === 1 && g2[1].profiles.length === 0,
      'VA-7 duplicate-id split: claimed id paints on one card only',
      'dark=' + dark.profiles.length + ' user=' + user.profiles.length +
      ' belt=' + g2[1].profiles.length);
  }

  /* VA-8 genuine NEG paint: each sub's own profiles
   * still paint on its own card — clone subId profile
   * on the clone, group-only on the builtin, an
   * unrelated empty sub stays honestly empty. */
  {
    const S = loadSubs(subsSrc);
    const clone = await S.addSubscription(
      'DarkPX', 'https://example.invalid/darkpx-clone4');
    const W = makeWorld(appSrc, S);
    W.store.profiles = [groupOnly('leg1'),
      prof('clone1', { subId: clone.id, group: 'DarkPX' })];
    const groups = W.api.paintGroups(S, W.store);
    const dark = groups.find((g) => g.id === 'builtin-darkpx');
    const user = groups.find((g) => g.id === clone.id);
    const ermao = groups.find((g) => g.id === 'builtin-ermao');
    ok(dark.profiles.map((r) => r.id).join(',') === 'leg1' &&
       user.profiles.map((r) => r.id).join(',') === 'clone1' &&
       (!ermao || ermao.profiles.length === 0),
      'VA-8 (NEG) own profiles paint on own cards, empty sub empty',
      'dark=' + dark.profiles.length + ' user=' + user.profiles.length);
  }

  /* VA-9 MUTATION: identity forget call removed —
   * VA-1 resurrects on the failed sync. */
  {
    const mutated = appSrc.replace(
      'try { if (p) S.forgetProfileRef(p); } catch {}',
      'try {} catch {}');
    ok(mutated !== appSrc, 'VA-9a harness: forget-ref mutation applied');
    const S = loadSubs(subsSrc);
    const W = makeWorld(mutated, S);
    const leg = idLess('legNoid');
    W.store.profiles = [leg, prof('solo')];
    S.hydrateFromStore(W.store.profiles, []);
    await W.api.removeOneProfile(leg);
    await W.api.syncSubsProfilesToStore();
    ok(W.names() === 'solo,legNoid' && W.diskNames() === 'solo,legNoid',
      'VA-9 (MUTATION) no identity forget: resurrection returns — VA-1 bites',
      'names=' + W.names() + ' disk=' + W.diskNames());
  }

  /* VA-10 MUTATION: paint claimed exclusion removed —
   * VA-7b belt shape paints the claimed id twice. */
  {
    const mutated = appSrc.replace(
      '!paintClaimedRefs.has(p) && !(p.id && paintClaimedIds.has(p.id)) &&',
      '');
    ok(mutated !== appSrc, 'VA-10a harness: paint-claim mutation applied');
    const W = makeWorld(mutated, paintStub([
      liveGroup('builtin-darkpx', 'DarkPX', [row('leg1')]),
      liveGroup('user-clone', 'DarkPX', []),
    ]));
    W.store.profiles = [prof('leg1', { subId: 'user-clone', group: 'DarkPX' })];
    const g = W.api.paintGroups(W.S, W.store);
    ok(g[0].profiles.length === 1 && g[1].profiles.length === 1,
      'VA-10 (MUTATION) no cross-group claim: double paint returns — VA-7 bites',
      'clone=' + g[1].profiles.length);
  }

  /* VA-11 MUTATION: first-name attribution removed —
   * a live id-less builtin row cannot claim by id, so
   * the clone fallback paints it again (VA-6 shape). */
  {
    const mutated = appSrc.replace(
      'firstGroupIdByName.get(g.name) === g.id', 'true');
    ok(mutated !== appSrc, 'VA-11a harness: first-name mutation applied');
    const W = makeWorld(mutated, paintStub([
      liveGroup('builtin-darkpx', 'DarkPX', [row('', 'legNoid')]),
      liveGroup('user-clone', 'DarkPX', []),
    ]));
    W.store.profiles = [idLess('legNoid')];
    const g = W.api.paintGroups(W.S, W.store);
    const W2 = makeWorld(appSrc, paintStub([
      liveGroup('builtin-darkpx', 'DarkPX', [row('', 'legNoid')]),
      liveGroup('user-clone', 'DarkPX', []),
    ]));
    W2.store.profiles = [idLess('legNoid')];
    const g2 = W2.api.paintGroups(W2.S, W2.store);
    ok(g2[1].profiles.length === 0 && g[1].profiles.length === 1,
      'VA-11 (MUTATION) no first-name rule: id-less double paint — VA-6 bites',
      'fixed clone=' + g2[1].profiles.length +
      ' mutated clone=' + g[1].profiles.length);
  }

  /* VA-12 MUTATION: swap neutralised — member keeps
   * the pre-edit object, so the card paints/pings
   * stale fields (VA-4 shape; id-based forget still
   * prevents resurrection on Delete). */
  {
    const mutated = subsSrc.replace(
      'if (p !== oldProfile &&\n' +
      '            !(newProfile.id && p && p.id === newProfile.id)) return p;',
      'return p;');
    ok(mutated !== subsSrc, 'VA-12a harness: swap mutation applied');
    const S = loadSubs(mutated);
    const W = makeWorld(appSrc, S);
    const original = groupOnly('leg1');
    W.store.profiles = [original, prof('solo')];
    S.hydrateFromStore(W.store.profiles, []);
    const edited = { ...original, name: 'leg1-edited' };
    W.store.profiles = W.store.profiles.map(
      (p) => p.id === edited.id ? edited : p);
    S.swapProfileRef(original, edited);
    const member = S.profilesOf('builtin-darkpx')[0];
    ok(member === original && member.name === 'leg1',
      'VA-12 (MUTATION) no swap: member paints pre-edit fields — VA-4 bites',
      'member=' + (member && member.name));
  }

  console.log('\n' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
