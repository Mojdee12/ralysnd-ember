'use strict';
/* BUILD 2053 (M5) tier-(b) leg: the Mozilla account-store
 * migration, proven against the REAL shipped core.
 *
 * Seed feasibility (decided from source): the core's account
 * store is PLAIN JSON — <data dir>/accounts/<id>/account.json
 * (non-secret record) + credentials.json (fxa.SavedTokens +
 * optional password), written with securefile.WritePrivate
 * (owner-only permissions, no encryption) —
 * src2/core/internal/accounts/store.go:23-27,132-146 and
 * password.go:161-164, fxa/tokens.go:6-18. Store.List() (the
 * boot path behind OpenAccounts -> daemon accounts=N) reads
 * account.json only. A minimal store is therefore fabricable
 * verbatim, and this leg fabricates one.
 *
 * What the leg proves:
 *   1. BASELINE: the shipped core booted on a fresh data dir
 *      reports accounts=0 (GET /api/accounts is empty) — the
 *      owner's symptom, reproduced.
 *   2. An OLD-SHAPE data dir (a previous install's user-data)
 *      is seeded with the fabricated store.
 *   3. The step-5b rescue's copy semantics are applied to it:
 *      the accounts subtree ONLY is copied (robocopy /E on
 *      win32, the same verb the .iss uses; fs.cpSync fallback)
 *      into the new data dir, exactly as RescueAccountStoreFrom
 *      does — the .iss itself is compiled and run by the
 *      install-over smoke, not by this leg.
 *   4. MIGRATED: the shipped core booted on the migrated dir
 *      reports the seeded account (accounts>=1, the seeded id
 *      and email) via GET /api/accounts.
 *   5. NEVER-OVERWRITE: a destination that already holds its
 *      OWN store is left untouched by the same copy step when
 *      the guard is applied (the leg models the .iss guard:
 *      DirHasAccountStore(dst) => skip) — the destination's
 *      own account survives and the candidate's does not
 *      appear alongside it.
 *
 * Honest limits: the fabricated credentials are fixtures, not
 * a real FxA account — the leg proves the store is SEEN and
 * counted by the real core (the migration's whole question),
 * not that Mozilla would honour the tokens. The Inno script's
 * own execution is proven by its compile + the install-over
 * smoke in build-windows.ps1; this leg proves the copy
 * semantics against the shipped binary.
 *
 * RESTORED 2026-12-10 (CI run 48465461427): Phase 3 deleted
 * this file but never updated harness2050-tierb.ps1, so TierB
 * died on the missing module. Restored verbatim — every
 * dependency re-verified against the rebased tree: the
 * -app/-data-dir flags, config.json dashboard.listen,
 * local-api.token, GET /api/accounts, the store shape
 * (accounts/<id>/account.json + credentials.json, List reads
 * account.json only), the SavedTokens seed shape, and the
 * .iss step-5b rescue (app/windows/installer/firefox-vpn.iss).
 * Runner-only (win32). Exit 0 = proof, 1 = finding. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');

const installRoot = process.argv[2];
if (!installRoot) { console.error('usage: harness2053-mozilla-store-leg.cjs <installRoot>'); process.exit(2); }
const coreExe = path.join(installRoot, 'core', 'firefox-vpn-core.exe');
if (!fs.existsSync(coreExe)) { console.error('mozilla store leg: shipped core not found at ' + coreExe); process.exit(1); }

let fails = 0;
const ok = (cond, name, extra) => {
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SEED_ID = 'a1b2c3d4e5f6'; /* store.go newID(): 6 random bytes, hex */
const SEED_EMAIL = 'leg-seed@example.com';
const OWN_ID = 'f6e5d4c3b2a1';
const OWN_EMAIL = 'leg-own@example.com';

/* The fabricated minimal store: exactly the files
 * accounts.OpenStore/List read, in the core's own shapes. */
function writeStore(dataDir, id, email) {
  const dir = path.join(dataDir, 'accounts', id);
  fs.mkdirSync(dir, { recursive: true });
  const account = {
    id, email, added_at: '2026-11-15T10:00:00Z', status: 'ready',
  };
  fs.writeFileSync(path.join(dir, 'account.json'), JSON.stringify(account, null, 2) + '\n');
  const credentials = {
    access_token: 'leg-fixture-access-token',
    refresh_token: 'leg-fixture-refresh-token',
    scope: 'https://identity.mozilla.com/apps/vpn',
    obtained_at: '2026-11-15T10:00:00Z',
    expires_in: 86400,
  };
  fs.writeFileSync(path.join(dir, 'credentials.json'), JSON.stringify(credentials, null, 2) + '\n');
}

/* DirHasAccountStore, the .iss guard, in JS. */
function dirHasAccountStore(dataDir) {
  const accountsDir = path.join(dataDir, 'accounts');
  let entries;
  try { entries = fs.readdirSync(accountsDir, { withFileTypes: true }); } catch { return false; }
  return entries.some((e) => e.isDirectory() &&
    fs.existsSync(path.join(accountsDir, e.name, 'account.json')));
}

/* RescueAccountStoreFrom's copy: robocopy /E of the accounts
 * subtree on win32 (the .iss's own verb), fs.cpSync elsewhere. */
function copyAccountsSubtree(srcDataDir, dstDataDir) {
  const src = path.join(srcDataDir, 'accounts');
  const dst = path.join(dstDataDir, 'accounts');
  fs.mkdirSync(dst, { recursive: true });
  if (process.platform === 'win32') {
    const r = spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'Robocopy.exe'),
      [src, dst, '/E', '/COPY:DAT', '/R:2', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS'],
      { windowsHide: true });
    if (r.status === null || r.status >= 8) throw new Error('robocopy failed: ' + r.status);
  } else {
    fs.cpSync(src, dst, { recursive: true });
  }
}

function localToken(dataDir) {
  try { return fs.readFileSync(path.join(dataDir, 'local-api.token'), 'utf8').trim() || null; }
  catch { return null; }
}
function getAccounts(dataDir, port) {
  return new Promise((resolve) => {
    const headers = {};
    const t = localToken(dataDir);
    if (t) headers['x-local-token'] = t;
    const req = http.request({
      hostname: '127.0.0.1', port, path: '/api/accounts', method: 'GET', headers, timeout: 10000,
    }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { /* non-JSON */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', (e) => resolve({ status: 0, json: null, error: String(e.message || e) }));
    req.end();
  });
}

/* Boot the shipped core on dataDir; resolve with its
 * /api/accounts answer once the local API is up. */
async function bootAndListAccounts(dataDir, port) {
  const core = spawn(coreExe, ['-app', '-data-dir', dataDir], { windowsHide: true });
  let coreOut = '';
  core.stdout.on('data', (d) => { coreOut += d; });
  core.stderr.on('data', (d) => { coreOut += d; });
  try {
    for (let i = 0; i < 60; i++) {
      await sleep(1000);
      if (!localToken(dataDir)) continue;
      const r = await getAccounts(dataDir, port);
      if (r.status === 200 && r.json) return { answer: r, coreOut };
    }
    return { answer: { status: 0, json: null }, coreOut };
  } finally {
    try { core.kill(); } catch { /* already gone */ }
  }
}

function accountList(answer) {
  const a = answer && answer.json && answer.json.accounts;
  return Array.isArray(a) ? a : null;
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2053-m5-'));
  try {
    /* The core reads its dashboard listen from config.json in
     * the data dir; pin a leg-private port per boot via three
     * pre-written configs so boots never collide. */
    const oldDir = path.join(tmp, 'old-install', 'user-data');
    const newDir = path.join(tmp, 'new-install', 'user-data');
    const ownDir = path.join(tmp, 'own-install', 'user-data');
    for (const d of [oldDir, newDir, ownDir]) fs.mkdirSync(d, { recursive: true });
    const setListen = (d, port) => fs.writeFileSync(path.join(d, 'config.json'),
      JSON.stringify({ dashboard: { listen: '127.0.0.1:' + port } }, null, 2) + '\n');
    setListen(newDir, 10931);
    setListen(oldDir, 10932);
    setListen(ownDir, 10933);

    /* 1. BASELINE: fresh data dir boots accounts=0. */
    const baseline = await bootAndListAccounts(newDir, 10931);
    const baseList = accountList(baseline.answer);
    ok(baseList !== null && baseList.length === 0,
      'baseline: shipped core on a fresh data dir reports accounts=0 (the owner symptom)',
      'status=' + baseline.answer.status + ' tail: ' + baseline.coreOut.slice(-300));

    /* 2. Seed the old-shape dir; sanity: it boots accounts=1
     * in place (the store is real to the core). */
    writeStore(oldDir, SEED_ID, SEED_EMAIL);
    ok(dirHasAccountStore(oldDir), 'seed: the fabricated store passes the DirHasAccountStore test');
    const inPlace = await bootAndListAccounts(oldDir, 10932);
    const inPlaceList = accountList(inPlace.answer);
    ok(inPlaceList !== null && inPlaceList.length === 1 && inPlaceList[0].id === SEED_ID,
      'seed: shipped core booted on the old dir itself reports the seeded account',
      JSON.stringify(inPlaceList).slice(0, 200));

    /* 3+4. Apply the rescue copy (guard: destination has no
     * store) and boot the migrated dir. */
    ok(!dirHasAccountStore(newDir), 'migration precondition: the new data dir has no store of its own');
    if (!dirHasAccountStore(newDir)) copyAccountsSubtree(oldDir, newDir);
    ok(fs.existsSync(path.join(newDir, 'accounts', SEED_ID, 'account.json')) &&
       fs.existsSync(path.join(newDir, 'accounts', SEED_ID, 'credentials.json')),
      'migration: the accounts subtree (account.json + credentials.json) arrived at the mirror path');
    const migrated = await bootAndListAccounts(newDir, 10931);
    const migList = accountList(migrated.answer);
    ok(migList !== null && migList.length >= 1 &&
       migList.some((a) => a.id === SEED_ID && a.email === SEED_EMAIL),
      'MIGRATED: shipped core booted on the migrated dir reports accounts>=1 — the seeded account',
      JSON.stringify(migList).slice(0, 200) + ' tail: ' + migrated.coreOut.slice(-300));

    /* 5. NEVER-OVERWRITE: a destination with its OWN store is
     * skipped by the guard; its account survives alone. */
    writeStore(ownDir, OWN_ID, OWN_EMAIL);
    if (!dirHasAccountStore(ownDir)) copyAccountsSubtree(oldDir, ownDir); /* guard: must NOT run */
    ok(!fs.existsSync(path.join(ownDir, 'accounts', SEED_ID)),
      'never-overwrite: the guard kept the candidate store OUT of a destination that has its own');
    const own = await bootAndListAccounts(ownDir, 10933);
    const ownList = accountList(own.answer);
    ok(ownList !== null && ownList.length === 1 && ownList[0].id === OWN_ID,
      'never-overwrite: the destination boots with exactly its own account',
      JSON.stringify(ownList).slice(0, 200));
  } catch (e) {
    ok(false, 'mozilla store leg completed', String(e && e.stack || e).slice(0, 600));
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ }
  }
  console.log(fails === 0 ? 'mozilla store leg: PASS' : 'mozilla store leg: ' + fails + ' FAILURES');
  process.exit(fails === 0 ? 0 : 1);
})();
