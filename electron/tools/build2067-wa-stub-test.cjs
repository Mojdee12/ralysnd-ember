'use strict';
/* BUILD 2067 fix round WA — adversarial round-18
 * ADV18-1/ADV18-2 (Low), VA siblings.
 *
 * ADV18-1: VA's paint claim seeded claimedRefs only
 * from fallback picks and claimedIds from live ROWS
 * (plain objects, no refs), so an id-less profile
 * held as a live member of a non-first group (clone
 * DarkPX adopted it while the builtin was live; the
 * builtin then emptied) was claimed by neither set
 * and first-name attribution painted it on BOTH
 * cards while the builtin's Ping measured zero
 * members. Fix: seed claimed refs (and ids) from
 * live members via profilesOf per group.
 *
 * ADV18-2: the editor store map replaced EVERY
 * same-id copy with the edited profile, but
 * swapProfileRef replaced only the exact original
 * ref — editing the non-member duplicate copy left
 * the member stale, and a failed Update-all sync
 * pushed it back over the edit and re-vaulted its
 * credential. Fix: swap member entries by truthy
 * id as well as by ref (mirroring the store map,
 * collapsing duplicate entries per list), and the
 * editor save dedupes the edited copies in the
 * store to one (scoped; a falsy edited id never
 * matches distinct id-less profiles).
 *
 * Method: REAL app.js regions (persists, sync,
 * removeOneProfile, paint groups mapping, editor
 * save map/dedupe/swap wiring) + REAL v2ray-subs
 * module (hydrate/swap/ping/rename). Mutations
 * remove each mechanism alone.
 * Run: node electron/tools/build2067-wa-stub-test.cjs */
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
/* Real paint groups mapping, verbatim from
 * paintV2raySubs (DOM rendering after it excluded). */
const paintRegion = (src) =>
  'function paintGroups(S, store) {\n' +
  sliceOf(src, '  const persistedSubs = store.subscriptions',
    '  const picker = S.getPicker();') +
  '  return groups;\n}\n';
/* Real editor-save region: store map + edited-copy
 * dedupe + swapProfileRef wiring, verbatim from the
 * profile editor's Save handler (persist excluded;
 * tests persist via sync/persistProfiles). */
const editorRegion = (src) =>
  'function editorSave(store, original, edited) {\n' +
  sliceOf(src, 'let editedKept = false;',
    'await persistProfiles();') +
  '}\n';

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
    svc: async () => { throw new Error('no svc in WA locks'); },
    apiPost: async () => { throw new Error('no api in WA locks'); },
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
  vm.runInContext(region(src) + paintRegion(src) + editorRegion(src) +
    '\nthis.__api = { syncSubsProfilesToStore,' +
    ' removeOneProfile, paintGroups, editorSave,' +
    ' persistProfiles };', ctx);
  W.api = ctx.__api;
  W.names = () => W.store.profiles.map((p) => p.name).join(',');
  W.diskNames = () => (W.disk.profiles || []).map((p) => p.name).join(',');
  return W;
}
/* ADV18-1 exact setup: builtin DarkPX live with f1,
 * id-less group-only leg arrives and the same-name
 * clone adopts it, then f1 is deleted so the
 * builtin empties while the clone holds the leg. */
async function adv181World(src) {
  const S = loadSubs(subsSrc);
  const clone = await S.addSubscription(
    'DarkPX', 'https://example.invalid/darkpx-clone');
  const W = makeWorld(src, S);
  const f1 = prof('f1', { subId: 'builtin-darkpx', group: 'DarkPX' });
  const leg = idLess('legNoid');
  W.store.profiles = [f1];
  W.api.paintGroups(S, W.store);
  W.store.profiles = [f1, leg];
  const before = W.api.paintGroups(S, W.store);
  const cloneHeld = S.profilesOf(clone.id)[0] === leg &&
    S.profilesOf('builtin-darkpx')[0] === f1;
  await W.api.removeOneProfile(f1);
  return { S, W, clone, f1, leg, before, cloneHeld };
}

(async () => {
  /* WA-0 source locks: member-ref seeding, by-id
   * swap and editor dedupe present and wired. */
  {
    ok(appSrc.includes('(S.profilesOf(g.id) || []).forEach((p) => {') &&
       appSrc.includes('paintClaimedRefs.add(p);'),
      'WA-0a paint claimed refs seed from live members via profilesOf');
    ok(subsSrc.includes(
         '!(newProfile.id && p && p.id === newProfile.id)') &&
       appSrc.includes('let editedKept = false;') &&
       appSrc.includes('(edited.id && p && p.id === edited.id)'),
      'WA-0b swap by truthy id + editor save dedupe wired');
  }

  /* WA-1 ADV18-1 exact: id-less member held by the
   * clone paints on the clone card only after the
   * builtin empties; builtin Ping is the honest
   * empty note, matching its empty card; sync
   * stable, leg kept once. */
  {
    const { S, W, clone, cloneHeld } = await adv181World(appSrc);
    const groups = W.api.paintGroups(S, W.store);
    const dark = groups.find((g) => g.id === 'builtin-darkpx');
    const user = groups.find((g) => g.id === clone.id);
    const ping = await S.pingSubscription('builtin-darkpx');
    await W.api.syncSubsProfilesToStore();
    ok(cloneHeld && dark.profiles.length === 0 &&
       user.profiles.map((r) => r.name).join(',') === 'legNoid' &&
       ping.empty === true && /has no servers yet/.test(ping.note) &&
       W.names() === 'legNoid' && W.diskNames() === 'legNoid',
      'WA-1 (ADV18-1) id-less clone member paints once, Ping matches card',
      'dark=' + dark.profiles.length + ' user=' + user.profiles.length +
      ' names=' + W.names() + ' disk=' + W.diskNames());
  }

  /* WA-2 ADV18-1 rename variant: clone renamed to
   * Foo after adopting the leg — builtin still
   * empty, Foo paints the leg once. */
  {
    const { S, W, clone } = await adv181World(appSrc);
    S.renameSubscription(clone.id, 'Foo');
    const groups = W.api.paintGroups(S, W.store);
    const dark = groups.find((g) => g.id === 'builtin-darkpx');
    const foo = groups.find((g) => g.id === clone.id);
    ok(dark.profiles.length === 0 &&
       foo.profiles.map((r) => r.name).join(',') === 'legNoid',
      'WA-2 (ADV18-1) renamed clone still sole painter of id-less member',
      'dark=' + dark.profiles.length + ' foo=' + foo.profiles.length);
  }

  /* WA-3 genuine NEG paint: two distinct id-less
   * members held by the clone are not collapsed or
   * hidden by claiming, and an own-subId Ermao
   * profile still paints its own card. */
  {
    const S = loadSubs(subsSrc);
    const clone = await S.addSubscription(
      'DarkPX', 'https://example.invalid/darkpx-clone3');
    const W = makeWorld(appSrc, S);
    const f1 = prof('f1', { subId: 'builtin-darkpx', group: 'DarkPX' });
    const erm = prof('erm1', { subId: 'builtin-ermao', group: 'Ermao' });
    W.store.profiles = [f1, erm];
    W.api.paintGroups(S, W.store);
    W.store.profiles = [f1, erm, idLess('noidA'), idLess('noidB')];
    W.api.paintGroups(S, W.store);
    await W.api.removeOneProfile(f1);
    const groups = W.api.paintGroups(S, W.store);
    const dark = groups.find((g) => g.id === 'builtin-darkpx');
    const user = groups.find((g) => g.id === clone.id);
    const ermao = groups.find((g) => g.id === 'builtin-ermao');
    ok(dark.profiles.length === 0 &&
       user.profiles.map((r) => r.name).join(',') === 'noidA,noidB' &&
       ermao.profiles.map((r) => r.id).join(',') === 'erm1',
      'WA-3 (NEG) distinct id-less members paint once each, own card intact',
      'dark=' + dark.profiles.length + ' user=' + user.profiles.length +
      ' ermao=' + ermao.profiles.length);
  }

  /* WA-4 ADV18-2 exact: duplicate-id store A/B
   * (subId builtin), hydrate adopts A, edit the
   * non-member copy B via the real editor-save
   * region — store dedupes to one edited, member
   * swaps by id, failed Update-all sync x2 keeps
   * the edit in store+disk and vaults the edited
   * credential, never A's. */
  {
    const S = loadSubs(subsSrc);
    const W = makeWorld(appSrc, S);
    const a = prof('leg1', { subId: 'builtin-darkpx', group: 'DarkPX' });
    const b = prof('leg1', { subId: 'builtin-darkpx', group: 'DarkPX',
      name: 'leg1-copy', uuid: 'uuid-copy' });
    W.store.profiles = [a, b, prof('solo')];
    S.hydrateFromStore(W.store.profiles, []);
    const memberWasA = S.profilesOf('builtin-darkpx')[0] === a;
    const edited = { ...b, name: 'leg1-edited', uuid: 'uuid-edited' };
    W.api.editorSave(W.store, b, edited);
    const afterSave = W.names() + '|' +
      (S.profilesOf('builtin-darkpx')[0] === edited);
    await W.api.persistProfiles();
    await W.api.syncSubsProfilesToStore();
    await W.api.syncSubsProfilesToStore();
    ok(memberWasA && afterSave === 'leg1-edited,solo|true' &&
       W.names() === 'solo,leg1-edited' &&
       W.diskNames() === 'solo,leg1-edited' &&
       S.profilesOf('builtin-darkpx').length === 1 &&
       /uuid-edited/.test(W.vault['cred:leg1'] || ''),
      'WA-4 (ADV18-2) editing non-member duplicate survives failed Update-all',
      'after=' + afterSave + ' names=' + W.names() +
      ' disk=' + W.diskNames() + ' vault=' + W.vault['cred:leg1']);
  }

  /* WA-5 ADV18-2 group-only variant: duplicate-id
   * group-only A/B, edit B — member and card show
   * the edited fields, sync stable. */
  {
    const S = loadSubs(subsSrc);
    const W = makeWorld(appSrc, S);
    const a = groupOnly('leg1');
    const b = { ...groupOnly('leg1'), name: 'leg1-copy',
      uuid: 'uuid-copy' };
    W.store.profiles = [a, b, prof('solo')];
    S.hydrateFromStore(W.store.profiles, []);
    const edited = { ...b, name: 'leg1-edited', uuid: 'uuid-edited' };
    W.api.editorSave(W.store, b, edited);
    const groups = W.api.paintGroups(S, W.store);
    const dark = groups.find((g) => g.id === 'builtin-darkpx');
    await W.api.syncSubsProfilesToStore();
    ok(S.profilesOf('builtin-darkpx')[0] === edited &&
       dark.profiles.map((r) => r.name).join(',') === 'leg1-edited' &&
       W.names() === 'leg1-edited,solo' &&
       W.diskNames() === 'leg1-edited,solo',
      'WA-5 (ADV18-2) group-only duplicate edit paints/pings current fields',
      'names=' + W.names() + ' dark=' +
      dark.profiles.map((r) => r.name).join(','));
  }

  /* WA-6 genuine NEG editor: dedupe is scoped to
   * the edited copies — unrelated duplicate-id
   * copies and distinct id-less profiles survive an
   * edit untouched; a single-copy edit keeps the
   * store length. */
  {
    const S = loadSubs(subsSrc);
    const W = makeWorld(appSrc, S);
    const a = groupOnly('leg1');
    const b = { ...groupOnly('leg1'), name: 'leg1-copy' };
    const x = prof('other'), y = { ...prof('other'), name: 'other-copy' };
    const n1 = idLess('noidA'), n2 = idLess('noidB');
    W.store.profiles = [a, b, x, y, n1, n2];
    S.hydrateFromStore(W.store.profiles, []);
    const edited = { ...b, name: 'leg1-edited' };
    W.api.editorSave(W.store, b, edited);
    const namesAfter = W.names();
    const solo = prof('solo');
    W.store.profiles = [solo];
    W.api.editorSave(W.store, solo, { ...solo, name: 'solo-edited' });
    ok(namesAfter === 'leg1-edited,other,other-copy,noidA,noidB' &&
       W.names() === 'solo-edited',
      'WA-6 (NEG) editor dedupe scoped: unrelated copies/id-less untouched',
      'names=' + namesAfter + ' solo=' + W.names());
  }

  /* WA-7 genuine NEG id-less swap/save: a falsy id
   * never matches by id — swapping one id-less
   * member leaves its distinct sibling member, and
   * the editor map replaces only the exact id-less
   * original in the store. */
  {
    const S = loadSubs(subsSrc);
    const W = makeWorld(appSrc, S);
    const n1 = idLess('noidA'), n2 = idLess('noidB');
    W.store.profiles = [n1, n2];
    S.hydrateFromStore(W.store.profiles, []);
    const edited = { ...n1, name: 'noidA-edited' };
    const swapped = S.swapProfileRef(n1, edited);
    const members = S.profilesOf('builtin-darkpx');
    W.api.editorSave(W.store, n1, edited);
    ok(swapped === 1 && members[0] === edited && members[1] === n2 &&
       W.names() === 'noidA-edited,noidB',
      'WA-7 (NEG) id-less swap/save exact-ref only, sibling untouched',
      'swapped=' + swapped + ' names=' + W.names());
  }

  /* WA-8 MUTATION: member-ref seeding removed —
   * WA-1 double-paints on both cards again. */
  {
    const mutated = appSrc.replace(
      '(S.profilesOf(g.id) || []).forEach((p) => {',
      '([]).forEach((p) => {');
    ok(mutated !== appSrc, 'WA-8a harness: seeding mutation applied');
    const { S, W, clone } = await adv181World(mutated);
    const groups = W.api.paintGroups(S, W.store);
    const dark = groups.find((g) => g.id === 'builtin-darkpx');
    const user = groups.find((g) => g.id === clone.id);
    ok(dark.profiles.length === 1 && user.profiles.length === 1,
      'WA-8 (MUTATION) no member seeding: double paint returns — WA-1 bites',
      'dark=' + dark.profiles.length + ' user=' + user.profiles.length);
  }

  /* WA-9 MUTATION: swap by-id removed (exact-ref
   * only, the ADV18-2 shape) — member stays stale
   * A and the failed sync reverts the edit. */
  {
    const mutated = subsSrc.replace(
      '!(newProfile.id && p && p.id === newProfile.id)', 'true');
    ok(mutated !== subsSrc, 'WA-9a harness: swap-by-id mutation applied');
    const S = loadSubs(mutated);
    const W = makeWorld(appSrc, S);
    const a = prof('leg1', { subId: 'builtin-darkpx', group: 'DarkPX' });
    const b = prof('leg1', { subId: 'builtin-darkpx', group: 'DarkPX',
      name: 'leg1-copy', uuid: 'uuid-copy' });
    W.store.profiles = [a, b, prof('solo')];
    S.hydrateFromStore(W.store.profiles, []);
    const edited = { ...b, name: 'leg1-edited', uuid: 'uuid-edited' };
    W.api.editorSave(W.store, b, edited);
    const memberStale = S.profilesOf('builtin-darkpx')[0] === a;
    await W.api.syncSubsProfilesToStore();
    ok(memberStale && W.names() === 'solo,leg1' &&
       /uuid-leg1/.test(W.vault['cred:leg1'] || ''),
      'WA-9 (MUTATION) exact-ref swap: edit reverts on failed sync — WA-4 bites',
      'names=' + W.names() + ' vault=' + W.vault['cred:leg1']);
  }

  /* WA-10 MUTATION: editor dedupe removed — the
   * store keeps edited,edited duplicate copies. */
  {
    const mutated = appSrc.replace(
      'if (editedKept) return false;', 'if (false) return false;');
    ok(mutated !== appSrc, 'WA-10a harness: dedupe mutation applied');
    const S = loadSubs(subsSrc);
    const W = makeWorld(mutated, S);
    const a = groupOnly('leg1');
    const b = { ...groupOnly('leg1'), name: 'leg1-copy' };
    W.store.profiles = [a, b, prof('solo')];
    S.hydrateFromStore(W.store.profiles, []);
    W.api.editorSave(W.store, b, { ...b, name: 'leg1-edited' });
    ok(W.names() === 'leg1-edited,leg1-edited,solo',
      'WA-10 (MUTATION) no editor dedupe: duplicate copies return — WA-4 bites',
      'names=' + W.names());
  }

  /* WA-11 MUTATION: falsy-id guard removed from
   * the editor map — editing one id-less profile
   * clobbers its distinct id-less sibling. */
  {
    const mutated = appSrc.replace(
      '(edited.id && p && p.id === edited.id)',
      '(p && p.id === edited.id)');
    ok(mutated !== appSrc, 'WA-11a harness: falsy-id mutation applied');
    const S = loadSubs(subsSrc);
    const W = makeWorld(mutated, S);
    const n1 = idLess('noidA'), n2 = idLess('noidB');
    W.store.profiles = [n1, n2];
    W.api.editorSave(W.store, n1, { ...n1, name: 'noidA-edited' });
    ok(W.names() === 'noidA-edited',
      'WA-11 (MUTATION) no falsy-id guard: id-less sibling clobbered — WA-7 bites',
      'names=' + W.names());
  }

  console.log('\n' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
