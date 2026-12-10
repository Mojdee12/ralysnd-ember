'use strict';
/* BUILD 2059 (Phase 5, unique installer wizard, D-03/D-04/D-09) stub locks.
 *
 * Covers:
 *  - D-09 INSTALLER TRUTH: the Inno .iss ships (ISCC on the .iss in
 *    the build script, per-machine, no electron-builder NSIS build
 *    anywhere in the pipeline — `npm run dist` is invoked NOWHERE).
 *    The nsis block in electron/package.json is dead config; its
 *    removal is a coordinator follow-up (appearance worker owns
 *    that file) — this suite pins the BEHAVIOUR, not the block.
 *  - The .iss dark directives + fallback art (Phase 5): WizardStyle
 *    modern dark, back colour/image/opacity, the 7-step banner list,
 *    the 58x58 small shield, and the fallback art files on disk.
 *  - The desktop-icon truth: the [Tasks] desktopicon entry carries
 *    Flags: unchecked (a task without it defaults CHECKED — the
 *    installer spec's "unchecked by default (as today)" was wrong
 *    for the script as it stood), and the wizard passes /TASKS only
 *    when the box is checked.
 *  - D-03/D-04: NO launch path anywhere — no [Run] entry, no launch
 *    checkbox on the Finished page, no "Launch Ember" string in the
 *    wizard or the .iss. Nothing launches, nothing connects.
 *  - The wizard source locks: the true arc endpoints (Tehran
 *    (569,200) / Frankfurt (432,128), 56 dots, 0.22 lift — the
 *    mobile MapViewTransform projection, not the sample's long
 *    sweep), the mobile-map PNG (1600x1120, not the stand-in back
 *    image), the dev manifest placeholder (unstamped wizard refuses
 *    an install), and the build-script manifest + bundle step.
 *  - The ISCC 6.7.4 pin gate in the build script, the wizard stub
 *    registration, and the 53-entry stub-list count (a suite
 *    silently dropped from the list defeats the list's own
 *    ran==listed assertion, so the count itself is pinned here).
 *  - Phase 5 SCAN FIX (F1/F2/F3/F5/F8/F9): the dead close after
 *    the install ends (requestCancel on an exited proc), the
 *    fake-high upgrade percent (baseline snapshot + indeterminate
 *    state), the setup exe icon (new shield, md5-pinned), the
 *    back-image alpha channel (RGBA), the embedded wizard-exe
 *    icon (go-winres, manifest none), and the OS-close graceful
 *    cancel in the post-Run cleanup.
 *  - Phase 5 CI FIX ROUND (run 48511989381): the ISCC shim trap —
 *    the Chocolatey shim ISCC.exe reports FileVersion 0.0.0.0 and
 *    Get-Command finds it, so the gate MUST resolve the real
 *    compiler (install locations, then the Inno uninstall key)
 *    and re-read the version off THAT file before the pin judges
 *    anything. The lock pins the order: first read, real-compiler
 *    resolution keyed on the unverifiable version, re-read, pin.
 *
 * Node only, no ports, no processes. Exit code is the gate:
 * 0 = all green. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const winWork = path.join(__dirname, '..', '..');
const installerDir = path.join(winWork, 'app', 'windows', 'installer');
const wizardDir = path.join(installerDir, 'wizard');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const read = (p) => fs.readFileSync(p, 'utf8');
const pngSize = (p) => {
  const b = fs.readFileSync(p);
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504E47) return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
};

/* ---------- D-09: installer truth ---------- */
function sectionInstallerTruth() {
  const build = read(path.join(winWork, 'scripts', 'build-windows.ps1'));
  ok(!build.includes('npm run dist'),
    'D09: `npm run dist` (the only path that would build the electron-builder NSIS target) is invoked NOWHERE in the build script');
  const buildNoComments = build.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n')
    .replace('electron-builder output not found at $unpacked', '');
  ok(!buildNoComments.includes('electron-builder'),
    'D09: no electron-builder invocation remains in the build script outside comments (the only builder use is npm run build = --dir unpacked output)');
  ok(build.includes('ISCC') && build.includes('firefox-vpn.iss'),
    'D09: the build script compiles the .iss with ISCC');
  ok(build.includes('/DAppVersion=$version') && build.includes('/DSourceDir=$app'),
    'D09: the ISCC invocation passes the version and the staged app dir');
  const iss = read(path.join(installerDir, 'firefox-vpn.iss'));
  const flat = iss.replace(/\r\n/g, '\n');
  ok(/PrivilegesRequired=admin/.test(flat), 'D09: the shipped installer is per-machine (PrivilegesRequired=admin)');
  ok(!/PrivilegesRequired=lowest/.test(flat), 'D09: per-user lowest is gone from the .iss');
  ok(!flat.includes('electron-builder') && !flat.includes('nsis'),
    'D09: the .iss carries no electron-builder/NSIS residue');
  ok(build.includes('Ralysnd-Ember-$version-Windows-Setup.zip'),
    'D09: the shipped bundle is the wizard + setup zip (matches the CI dist/*.zip glob)');
  ok(build.includes('Install-Ralysnd-Ember.exe'),
    'D09: the wizard exe is built by the Package stage (name deliberately NOT matching dist/*Setup*.exe)');
}

/* ---------- .iss dark directives + fallback art ---------- */
function sectionIssDark() {
  const iss = read(path.join(installerDir, 'firefox-vpn.iss'));
  const flat = iss.replace(/\r\n/g, '\n');
  ok(flat.includes('WizardStyle=modern dark hidebevels includetitlebar'),
    'ISS: fallback wizard is modern dark, no bevels, title bar included');
  ok(flat.includes('WizardBackColor=#050607'), 'ISS: WizardBackColor is the mobile base bottom #050607');
  ok(flat.includes('WizardBackImageFile=ember-wizard-back-2026-12-09.png'),
    'ISS: WizardBackImageFile is the ember back master');
  ok(flat.includes('WizardBackImageOpacity=150'), 'ISS: WizardBackImageOpacity=150 (best spec §6.2)');
  const banner = flat.match(/^WizardImageFile=(.*)$/m);
  ok(banner && banner[1].split(',').length === 7,
    'ISS: WizardImageFile is the full verified 7-step DPI list (164..410)');
  ok(banner && banner[1].startsWith('ember-wizard-banner-shield-164x314.png') &&
     banner[1].endsWith('ember-wizard-banner-shield-410x797.png'),
    'ISS: banner list runs 164x314 -> 410x797 in DPI order');
  ok(flat.includes('WizardSmallImageFile=ember-wizard-small-shield-58.png'),
    'ISS: WizardSmallImageFile is the single 58x58 shield (Inno scales it; the 6.7 small-image DPI table is unverified)');
  const sizes = ['164x314', '192x386', '246x459', '273x556', '328x604', '355x700', '410x797'];
  for (const s of sizes) {
    const p = path.join(installerDir, `ember-wizard-banner-shield-${s}.png`);
    ok(fs.existsSync(p) && JSON.stringify(pngSize(p)) === JSON.stringify({ w: +s.split('x')[0], h: +s.split('x')[1] }),
      `ISS: banner art ember-wizard-banner-shield-${s}.png exists at its stated size`);
  }
  ok(fs.existsSync(path.join(installerDir, 'ember-wizard-small-shield-58.png')) &&
     JSON.stringify(pngSize(path.join(installerDir, 'ember-wizard-small-shield-58.png'))) === JSON.stringify({ w: 58, h: 58 }),
    'ISS: small-shield art exists at 58x58');
  ok(fs.existsSync(path.join(installerDir, 'ember-wizard-back-2026-12-09.png')) &&
     JSON.stringify(pngSize(path.join(installerDir, 'ember-wizard-back-2026-12-09.png'))) === JSON.stringify({ w: 2240, h: 1120 }),
    'ISS: back-image art exists (2240x1120 master)');
  const backBytes = fs.readFileSync(path.join(installerDir, 'ember-wizard-back-2026-12-09.png'));
  ok(backBytes[25] === 6,
    'ISS: back image is RGBA (PNG colour type 6) — the 7.1.1 no-alpha-channel blend bug needs an alpha channel (pixels unchanged, alpha 255)', 'colour type ' + backBytes[25]);
  const iconLine = flat.match(/^SetupIconFile=(.*)$/m);
  ok(iconLine && iconLine[1].trim() === 'app_icon.ico',
    'ISS: SetupIconFile is the new shield app_icon.ico beside the .iss (not the old runner icon)');
  const shieldHash = crypto.createHash('md5').update(fs.readFileSync(path.join(installerDir, 'app_icon.ico'))).digest('hex');
  const electronHash = crypto.createHash('md5').update(fs.readFileSync(path.join(winWork, 'electron', 'assets', 'ember-icon-shield.ico'))).digest('hex');
  ok(shieldHash === electronHash && shieldHash === '35836c8f650ae17a560c74185f3e72a2',
    'ISS: installer app_icon.ico is byte-identical to electron/assets/ember-icon-shield.ico (ONE icon everywhere)', shieldHash);
  const issNoComments = flat.split('\n').filter((l) => !l.trim().startsWith(';')).join('\n');
  ok(!issNoComments.includes('runner\\resources\\app_icon.ico'),
    'ISS: the old runner icon path is referenced by no live directive in the .iss (only the F3 change comment mentions it)');
}

/* ---------- Desktop icon: unchecked by default, really created only when checked ---------- */
function sectionDesktopIcon() {
  const iss = read(path.join(installerDir, 'firefox-vpn.iss'));
  const task = iss.match(/^Name: "desktopicon";.*$/m);
  ok(task && task[0].includes('Flags: unchecked'),
    'ICON: [Tasks] desktopicon carries Flags: unchecked (without it Inno defaults the box CHECKED)');
  const lang = read(path.join(wizardDir, 'lang.go'));
  ok(lang.includes('if shortcut') && lang.includes('/TASKS=desktopicon'),
    'ICON: SetupArgs passes /TASKS=desktopicon only when the wizard box is checked');
  ok(lang.includes('/TASKS is passed ONLY when'),
    'ICON: SetupArgs passes /TASKS ONLY when the wizard box is checked (the .iss default is unchecked; an empty /TASKS value is never relied on)');
}

/* ---------- D-03/D-04: no launch path anywhere ---------- */
function sectionNoLaunch() {
  const iss = read(path.join(installerDir, 'firefox-vpn.iss'));
  const flat = iss.replace(/\r\n/g, '\n');
  const runSection = flat.slice(flat.indexOf('\n[Run]\n'), flat.indexOf('\n[Code]'));
  ok(!/Filename:/.test(runSection),
    'D03: [Run] has NO entries — the service is installed from [Code] (exit-code-checked), nothing launches after install');
  ok(!/Launch Ember|launch.*ember/i.test(flat),
    'D03: the .iss contains no launch wording');
  const finished = read(path.join(wizardDir, 'web', 'finished.html'));
  ok(!/<input[^>]*type=["']?checkbox/i.test(finished),
    'D04: the Finished page has NO launch checkbox (owner order: nothing launches, nothing connects)');
  const finishedBody = finished.replace(/<!--[\s\S]*?-->/g, '');
  ok(!/launch/i.test(finishedBody),
    'D04: the Finished page contains no launch wording outside its documentation header');
  const goSrc = ['main_windows.go', 'host_windows.go', 'manifest.go', 'progress.go', 'arc.go', 'lang.go']
    .map((f) => read(path.join(wizardDir, f))).join('\n');
  ok(!/Launch Ember|launchApp|startApp/i.test(goSrc),
    'D04: the wizard Go source has no launch path');
  ok(!/net\.Dial|\.Dial\(|\.Connect\(/.test(goSrc),
    'D04: the wizard Go source has no connect call (net.Dial / Dial( / Connect() — the words "connects"/"dialog" in documentation comments are the prohibition, not a path)');
}

/* ---------- Wizard source locks: arc, map, manifest, build step ---------- */
function sectionWizard() {
  const installing = read(path.join(wizardDir, 'web', 'installing.html'));
  ok(installing.includes('var P0 = [569, 200], P2 = [432, 128], N = 56, LIFT = 0.22;'),
    'WIZ: the arc is rendered from the TRUE MapViewTransform endpoints Tehran (569,200) / Frankfurt (432,128), 56 dots, 0.22 lift');
  ok(installing.includes('__MAP_URI__'),
    'WIZ: the Installing page carries the mobile-map data-URI placeholder (bound at runtime)');
  const mapPath = path.join(wizardDir, 'web', 'map_backdrop_home.png');
  ok(fs.existsSync(mapPath) && JSON.stringify(pngSize(mapPath)) === JSON.stringify({ w: 1600, h: 1120 }),
    'WIZ: the wizard map is the mobile backdrop baked at wizard aspect (1600x1120 cover-crop, not re-drawn)');
  const back = fs.readFileSync(path.join(installerDir, 'ember-wizard-back-2026-12-09.png'));
  ok(!fs.readFileSync(mapPath).equals(back),
    'WIZ: the wizard map is NOT the stand-in back image');
  const manifest = JSON.parse(read(path.join(wizardDir, 'web', 'manifest.json')));
  ok(manifest.version === '0.0.0-dev' && manifest.totalFiles === 0,
    'WIZ: the repo manifest is the dev placeholder (version 0.0.0-dev, totalFiles 0) — the build stamps the real one into a staging copy');
  const manifestGo = read(path.join(wizardDir, 'manifest.go'));
  ok(manifestGo.includes('TotalFiles > 0'),
    'WIZ: Installable() refuses an unstamped manifest (TotalFiles must be > 0) — no fake progress is possible');
  const progressGo = read(path.join(wizardDir, 'progress.go'));
  ok(progressGo.includes('InspectDir') && progressGo.includes('ProgressPercent'),
    'WIZ: progress comes from counting real files against the manifest total');
  const mainGo = read(path.join(wizardDir, 'main_windows.go'));
  ok(mainGo.includes('exit 0') || mainGo.includes('code == 0'),
    'WIZ: the Finished page is shown only on a real Inno exit 0');
  ok(mainGo.includes('closeSetupGracefully') && mainGo.includes('forcedKill'),
    'WIZ: Cancel asks Inno to cancel itself first (WM_CLOSE, exit 5); a forced kill says so on the failure state');
  ok(mainGo.includes('NewWithOptions') && mainGo.includes('runSetupInteractiveFallback'),
    'WIZ: a missing WebView2 falls back to the stock Inno dark wizard (not a failure)');

  const build = read(path.join(winWork, 'scripts', 'build-windows.ps1'));
  ok(build.includes('6.7.4') && build.includes('Inno Setup 6.7.4 is required'),
    'WIZ: the build script gates ISCC on the pinned 6.7.4 (CI installs Inno unpinned via choco)');
  ok(build.includes('manifest.json') && build.includes('totalFiles'),
    'WIZ: the Package stage stamps the real manifest (version + file total) into the wizard staging copy');
  ok(build.includes('go build') && build.includes('-H=windowsgui'),
    'WIZ: the Package stage builds the wizard windowsgui (no console flash)');
  ok(build.includes('simply --arch amd64') && build.includes('--manifest none') &&
     build.includes('ember-icon.ico') && build.includes('rsrc.syso'),
    'F8: the Package stage embeds the shield into the wizard exe with go-winres (manifest none, staging-only .syso)');
  ok(build.includes('go-winres@v0.3.3'),
    'F8: go-winres is version-pinned (v0.3.3, verified) — no floating @latest');
  ok(!build.includes('go-winres make'),
    'F8: the Package stage uses `simply`, not `make` (no winres.json in the tree; --manifest none keeps the exe manifest-free)');
  /* N2 (Phase 5 scan fix, round 2): the v0.3.3 pin used to govern
   * only the fresh-install path — a pre-installed go-winres found
   * by Get-Command was used unchecked, so a stale binary on a
   * reused runner was silently accepted. The found binary is now
   * version-checked (`go version -m` reads the baked-in module
   * stamp; go-winres has no --version flag) before use, and
   * anything but v0.3.3 falls through to the pinned install. */
  const winresBlock = build.slice(build.indexOf('$winresCmd = Get-Command go-winres'),
    build.indexOf('& $winres simply'));
  ok(winresBlock.includes('& go version -m $winresCmd.Source') && winresBlock.includes('v0.3.3'),
    'N2: a pre-installed go-winres is version-checked (go version -m) before use — a stale binary on a reused runner is never silently accepted');
  ok(winresBlock.indexOf('& go version -m $winresCmd.Source') >= 0 &&
     winresBlock.indexOf('& go version -m $winresCmd.Source') < winresBlock.indexOf('$winres = $winresCmd.Source'),
    'N2: the version check precedes the use of the found binary (dropping the check trips this lock)');
  ok(winresBlock.includes('go install github.com/tc-hib/go-winres@v0.3.3'),
    'N2: the fresh-install path stays pinned at v0.3.3 (a non-v0.3.3 binary falls through to it)');
  /* R3-1 (Phase 5 scan fix, round 3): the three N2 checks above pin
   * the invocation, the order, and the fresh-install path — but
   * none pins the -match REGEX itself, so weakening it to v0.3,
   * dropping the anchor, or dropping the -match entirely left all
   * three green. This assertion pins the regex literal. */
  ok(winresBlock.includes('github\\.com/tc-hib/go-winres\\s+v0\\.3\\.3(\\s|$)'),
    'N2/R3-1: the version check matches the exact v0.3.3 module stamp, anchored — v0.3.30 / v0.3.3-beta must not pass');
  ok(build.includes('Compress-Archive -Path $wizardExe'),
    'WIZ: the Package stage bundles the wizard exe + setup exe into the shipped zip');

  /* Phase 5 scan fix locks (F1/F2/F9): the close-after-end, the
   * upgrade percent, and the OS-close graceful cancel. */
  const cancelFn = mainGo.slice(mainGo.indexOf('func (wz *wizard) requestCancel()'),
    mainGo.indexOf('func (wz *wizard) terminate()'));
  ok(cancelFn.includes('proc.exited()') &&
     cancelFn.indexOf('proc.exited()') < cancelFn.indexOf('closeSetupGracefully'),
    'F1: requestCancel checks proc.exited() BEFORE the graceful-cancel path (an exited proc closes, it is never WM_CLOSEd / Kill()d)');
  ok(cancelFn.includes('proc == nil'),
    'F1: the earlier Cancel-race fix still holds — requestCancel with no proc at all just closes');
  /* N3 (Phase 5 scan fix, round 2): the cancel goroutine must
   * re-check proc.exited() after the graceful close fails and
   * BEFORE setting forcedKill / Kill(). Without it, a setup
   * that exits non-zero on its own in that window is
   * mislabelled "partial install" instead of surfacing its
   * real exit code (the progress loop's case forced fires
   * before its default branch). */
  const cancelGo = cancelFn.slice(cancelFn.indexOf('go func() {'));
  ok(cancelGo.indexOf('closeSetupGracefully(proc)') < cancelGo.indexOf('proc.exited()') &&
     cancelGo.indexOf('proc.exited()') < cancelGo.indexOf('wz.forcedKill = true') &&
     cancelGo.indexOf('wz.forcedKill = true') < cancelGo.indexOf('proc.cmd.Process.Kill()'),
    'N3: the cancel goroutine re-checks proc.exited() after the graceful close fails and BEFORE setting forcedKill / Kill() (a self-failed setup surfaces its real exit code, not "partial install")');
  ok(mainGo.includes('wz.baseline = baseline') &&
     mainGo.includes('ProgressDisplay(baseline, count,'),
    'F2: startInstall snapshots the destination count before setup.exe starts and the progress loop consults it');
  ok(installing.includes('setIndeterminate') && installing.includes('Replacing files'),
    'F2: the Installing page has the indeterminate "Replacing files…" state (no percent) for upgrades');
  const postRun = mainGo.slice(mainGo.indexOf('wv.Run()'));
  ok(postRun.includes('closeSetupGracefully(proc)') &&
     postRun.indexOf('closeSetupGracefully(proc)') < postRun.indexOf('proc.cmd.Process.Kill()'),
    'F9: the post-Run cleanup tries the graceful cancel (WM_CLOSE) before the forced kill on OS-close');
  ok(build.includes("'repair2059-wizard-stub-test.cjs'"),
    'WIZ: this suite is registered in the blocking stub list');
  const listBlock = build.slice(build.indexOf('$stubSuites = @('), build.indexOf(')\n$stubSuitesRun'));
  const entries = (listBlock.match(/'[^']*-stub-test\.cjs'/g) || []).length;
  ok(entries === 53, 'WIZ: the stub list holds 53 suites (a silently dropped suite defeats the ran==listed assertion)', 'found ' + entries);
}

/* ---------- ISCC shim trap (Phase 5 CI fix round, run 48511989381) ---------- */
function sectionIsccShim() {
  const build = read(path.join(winWork, 'scripts', 'build-windows.ps1'));
  /* The gate block: from the ISCC lookup to the dist mkdir that
   * follows it. Every check below slices THIS block, so a gate
   * that moved or vanished fails here rather than passing on
   * stale text. */
  const gateStart = build.indexOf("# Inno Setup's compiler");
  const gateEnd = build.indexOf('New-Item -ItemType Directory -Force "$root\\dist"');
  ok(gateStart >= 0 && gateEnd > gateStart,
    'ISCC: the ISCC gate block is present and bounded in the build script');
  if (gateStart < 0 || gateEnd <= gateStart) return;
  const gate = build.slice(gateStart, gateEnd);
  ok(gate.includes('0.0.0.0'),
    'ISCC: the gate names the Chocolatey shim version (0.0.0.0) as the trigger — a version read straight off Get-Command is never trusted');
  ok(gate.includes('Inno Setup 6_is1'),
    'ISCC: the real compiler is resolved via the Inno uninstall registry key when the found version is unverifiable');
  ok(gate.includes('WOW6432Node'),
    'ISCC: the uninstall-key lookup covers the 32-bit view (Wow6432Node) — the 32-bit installer registers there on 64-bit Windows');
  const locationsUses = gate.split('$isccLocations | Where-Object').length - 1;
  ok(locationsUses === 2,
    'ISCC: the install locations are consulted TWICE — the PATH-miss fallback AND the real-compiler re-resolution', 'found ' + locationsUses);
  /* Order pins the fix: first read -> real-compiler resolution
   * (keyed on the unverifiable version) -> re-read off the real
   * file -> pin check. Reverting the gate to read the version
   * straight off the Get-Command result deletes the middle two
   * steps and trips every ordering check below. */
  const firstRead = gate.indexOf('(Get-Item $iscc).VersionInfo.FileVersion');
  const realAssign = gate.indexOf('$iscc = $isccReal');
  const realGuard = gate.indexOf('if ($isccReal) {');
  const secondRead = realAssign >= 0
    ? gate.indexOf('(Get-Item $iscc).VersionInfo.FileVersion', realAssign)
    : -1;
  const pinCheck = gate.indexOf('$isccParts.Count -lt 3');
  ok(firstRead >= 0 && realAssign > firstRead,
    'ISCC: the real compiler is assigned AFTER the first version read (the shim version is read, then discarded, never judged)');
  ok(gate.slice(firstRead, realAssign).includes('0.0.0.0'),
    'ISCC: the re-resolution is keyed on the unverifiable version (0.0.0.0 / missing / unparseable) between the first read and the real assignment');
  ok(realGuard >= 0 && realGuard < realAssign && secondRead > realAssign,
    'ISCC: the version is re-read off the real compiler ONLY inside the if ($isccReal) guard — no real compiler, no re-read');
  ok(pinCheck > secondRead && secondRead >= 0,
    'ISCC: the 6.7.4 pin check runs AFTER the re-read — the throw judges the real compiler version, never the shim version');
  ok(gate.includes('found ISCC $isccVersion at $iscc'),
    'ISCC: the pin throw reports the (re-read) version and the path it came from');
  ok(gate.includes('6.7.4') && gate.includes('Inno Setup 6.7.4 is required'),
    'ISCC: the pin stays STRICT 6.7.4 exactly — no warn-only, no silent pass (an unverifiable version still fails loudly)');
}

sectionInstallerTruth();
sectionIssDark();
sectionDesktopIcon();
sectionNoLaunch();
sectionWizard();
sectionIsccShim();
console.log('repair2059-wizard: ' + count + ' checks, ' + fails + ' failures');
process.exit(fails ? 1 : 0);
