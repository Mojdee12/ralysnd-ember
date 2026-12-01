'use strict';
/* BUILD 2053 (M5) — Mozilla account-store migration locks.
 *
 * The gap (established from code, see the M5 report): the
 * 2050 §2.8 step 1 discovery (DiscoverOldInstall) reads ONLY
 * the HKCU uninstall registration + the HKCU KeptDataIn note
 * — the pre-2050 per-user shapes. A previous PER-MACHINE
 * install (2050+) registers under HKLM, which was never read,
 * and the Flutter-era default folder
 * ({localappdata}\Programs\Ralysnd Ember) was never probed on
 * disk. Installing into a different folder than the previous
 * per-machine install (the owner's 2050 D:\Program Files\
 * Ralysnd Ember -> 2051/2052 C:\Ralysnd Ember path) therefore
 * stranded user-data\accounts\<id>\{account.json,
 * credentials.json} in the old tree and the Mozilla core
 * booted accounts=0.
 *
 * These pins lock the step-5b rescue added to firefox-vpn.iss:
 * HKLM + KeptDataIn + on-disk default candidates, copy of the
 * accounts subtree ONLY, destination-store-never-overwritten,
 * found-but-unverified aborts, §2.8 order preserved (rescue
 * inside step 5: after MigrateUserData, before step 6's
 * RemoveOldInstall), and no candidate tree ever deleted by
 * the rescue.
 *
 * EMBER_ISS_PATH overrides the .iss under test (the RED
 * demonstration points it at the 2052 .iss from 47bfe0b).
 * Exit code is the gate: 0 = all green. */
const fs = require('fs');
const path = require('path');

const electronDir = path.join(__dirname, '..');
const winWork = path.join(electronDir, '..');
const issPath = process.env.EMBER_ISS_PATH ||
  path.join(winWork, 'app/windows/installer/firefox-vpn.iss');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};

const iss = fs.readFileSync(issPath, 'utf8');
const flat = iss.replace(/\r\n/g, '\n');

function bodyOf(startMarker, endMarker) {
  const i = flat.indexOf(startMarker);
  if (i < 0) return '';
  const j = flat.indexOf(endMarker, i);
  return j < 0 ? flat.slice(i) : flat.slice(i, j);
}

/* ---------- the rescue exists and reads the missed roots ---------- */
ok(flat.includes('function DirHasAccountStore(DataDir: String): Boolean'),
  'M5: DirHasAccountStore exists (accounts\\<id>\\account.json is the store test)');
ok(flat.includes('function RescueAccountStore: Boolean'),
  'M5: RescueAccountStore (step 5b driver) exists');
ok(flat.includes('function RescueAccountStoreFrom(SrcDataDir, DstDataDir: String): Boolean'),
  'M5: RescueAccountStoreFrom (copy + verify one candidate) exists');
ok(flat.includes('function VerifyAccountStoreCopied(SrcDataDir, DstDataDir: String): Boolean'),
  'M5: VerifyAccountStoreCopied exists (per-file mirror + parseable account.json)');
ok(/RegQueryStringValue\(HKLM, OldUninstallKey, 'InstallLocation', Loc\)/.test(flat),
  'M5: the previous per-machine install is discovered via its HKLM uninstall InstallLocation (the root step 1 never read)');
ok(/RegQueryStringValue\(HKCU, KeptKey, KeptValue, Loc\)/.test(flat),
  'M5: the KeptDataIn note is also a rescue candidate');
ok(flat.includes("{localappdata}\\Programs\\{#AppDir}"),
  'M5: the Flutter-era default per-user folder ({localappdata}\\Programs\\Ralysnd Ember) is probed on disk');

/* ---------- never overwrite an existing destination store ---------- */
const rescueBody = bodyOf('function RescueAccountStore: Boolean', '// --- §2.8 step 6');
ok(rescueBody !== '', 'M5: RescueAccountStore body located');
const iGuard = rescueBody.indexOf('DirHasAccountStore(DstDataDir)');
const iTry = rescueBody.indexOf('TryRescueFrom');
ok(iGuard >= 0 && iTry > iGuard,
  'M5: the destination-store guard runs BEFORE any candidate copy (an existing store is never overwritten)');
ok(rescueBody.includes('if Attempted then') && rescueBody.includes('Result := False'),
  'M5: a found store whose copy does not verify fails the rescue (Setup aborts, nothing removed)');

/* ---------- only the accounts subtree is copied ---------- */
const fromBody = bodyOf('function RescueAccountStoreFrom', '// TryRescueFrom attempts');
ok(fromBody.includes("AddBackslash(SrcDataDir) + 'accounts'") &&
   fromBody.includes("AddBackslash(DstDataDir) + 'accounts'"),
  'M5: the rescue copies the accounts subtree only (src and dst both rooted at <data dir>\\accounts)');
ok(fromBody.includes('Robocopy') && fromBody.includes('VerifyAccountStoreCopied(SrcDataDir, DstDataDir)'),
  'M5: the rescue copy is robocopy /E (copy, never move) and is verified before it counts');
const rescueSection = bodyOf('// --- §2.8 step 5b', '// --- §2.8 step 6');
ok(rescueSection !== '' && !rescueSection.includes('DelTree'),
  'M5: the rescue never deletes a candidate tree (only §2.8 step 6 removes the step-1 tree)');

/* ---------- §2.8 order preserved: rescue inside step 5 ---------- */
const prep = bodyOf('function PrepareToInstall', '// --- §2.8 step 7');
const iMigrate = prep.indexOf('if not MigrateUserData then');
const iRescue = prep.indexOf('if not RescueAccountStore then');
const iRemove = prep.indexOf('RemoveOldInstall;');
ok(iMigrate >= 0 && iRescue > iMigrate,
  'M5: §2.8 order — the rescue runs AFTER the whole-tree migration (step 5)');
ok(iRemove > iRescue,
  'M5: §2.8 order — the rescue runs BEFORE old-tree removal (step 6, point of no return)');

/* ---------- the store test names the core's real files ---------- */
const hasBody = bodyOf('function DirHasAccountStore', '// VerifyAccountStoreCopied');
ok(hasBody.includes("'accounts'") && hasBody.includes("'\\account.json'"),
  'M5: DirHasAccountStore tests accounts\\<id>\\account.json — the core store layout (src2/core/internal/accounts/store.go)');

console.log('repair2053-m5: ' + count + ' checks, ' + fails + ' failures');
process.exit(fails ? 1 : 0);
