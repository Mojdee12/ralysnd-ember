'use strict';
/* BUILD 2050 — Workstream D (installer lane) stub locks.
 *
 * Covers:
 *  - R-42/R-43: electron/host/uninstall-cleanup.js driven against
 *    FAKED sc.exe / tapctl.exe (success + failure aggregation):
 *    AmneziaWGTunnel$* enumeration, stop-prove polling, delete,
 *    wait-gone, the OpenVPN adapter step (log-but-continue), and
 *    keep-vs-delete-data semantics against real temp dirs.
 *  - R-41 / study §2.8: source pins on the rewritten Inno script
 *    (per-machine, the 7-step sequence in order, no ember-service
 *    install anywhere, --uninstall-cleanup before file deletion).
 *  - Build lane: build-windows.ps1 (BuildNumber 2050, the service
 *    binary no longer staged, the 2050 suites listed) and the
 *    update-installed-windows.ps1 tombstone (S-2 RETIRE).
 *
 * The real proof for the Inno script itself is its compile in
 * CI; these pins keep the sequence from silently drifting.
 * Exit code is the gate: 0 = all green. */
const fs = require('fs');
const os = require('os');
const path = require('path');

const electronDir = path.join(__dirname, '..');
const winWork = path.join(electronDir, '..');
const hostDir = path.join(electronDir, 'host');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};

const UC = require(path.join(hostDir, 'uninstall-cleanup'));

/* ---------- fake SCM ----------
 * services: Map name -> { state: 1|4, stopAfter: n queries until
 * STOPPED once stopping, neverStop, deleteLingers } */
function makeFakeSc(services, calls) {
  return async (file, args) => {
    const base = path.basename(String(file).replace(/\\/g, '/')).toLowerCase();
    calls.push(base + ' ' + args.join(' '));
    if (base !== 'sc.exe') throw new Error('fake only handles sc.exe, got ' + file);
    const [verb, a, b] = args;
    if (verb === 'query' && a === 'state=') {
      let out = '';
      for (const name of services.keys()) out += '\r\nSERVICE_NAME: ' + name + '\r\n        TYPE               : 10  WIN32_OWN_PROCESS\r\n';
      return { code: 0, stdout: out, stderr: '' };
    }
    if (verb === 'query') {
      const s = services.get(a);
      if (!s) return { code: 1060, stdout: '', stderr: '[SC] OpenService FAILED 1060' };
      if (s.stopping && s.stopAfter != null) {
        s.queries = (s.queries || 0) + 1;
        if (s.queries >= s.stopAfter) s.state = 1;
      }
      return { code: 0, stdout: 'SERVICE_NAME: ' + a + '\r\n        STATE              : ' + s.state + (s.state === 1 ? '  STOPPED' : '  RUNNING') + '\r\n', stderr: '' };
    }
    if (verb === 'stop') {
      const s = services.get(a);
      if (!s) return { code: 1060, stdout: '', stderr: '' };
      if (!s.neverStop) s.stopping = true;
      return { code: 0, stdout: '', stderr: '' };
    }
    if (verb === 'delete') {
      const s = services.get(a);
      if (!s) return { code: 1060, stdout: '', stderr: '' };
      if (!s.deleteLingers) services.delete(a);
      return { code: 0, stdout: '[SC] DeleteService SUCCESS', stderr: '' };
    }
    return { code: 5, stdout: '', stderr: 'fake: unhandled ' + args.join(' ') };
  };
}

function makeCleanup(services, extra) {
  const calls = [];
  const lines = [];
  const cleanup = UC.createCleanup({
    run: makeFakeSc(services, calls),
    log: (l) => lines.push(String(l)),
    scExe: 'C:\\Windows\\System32\\sc.exe',
    pollMs: 1, stopTimeoutMs: 60, goneTimeoutMs: 60,
    ...(extra || {}),
  });
  return { cleanup, calls, lines };
}

async function sectionCleanup() {
  // Parsers.
  ok(UC.parseServiceState('        STATE              : 4  RUNNING') === 4, 'A: parseServiceState RUNNING=4');
  ok(UC.parseServiceState('        STATE              : 1  STOPPED') === 1, 'A: parseServiceState STOPPED=1');
  ok(UC.parseServiceState('no state here') === null, 'A: parseServiceState absent=null');
  ok(JSON.stringify(UC.parseServiceNames('SERVICE_NAME: a\r\nSERVICE_NAME: AmneziaWGTunnel$x\r\n')) === '["a","AmneziaWGTunnel$x"]', 'A: parseServiceNames');
  ok(UC.isAWGTunnelService('AmneziaWGTunnel$ember') && !UC.isAWGTunnelService('AmneziaWGManager') && !UC.isAWGTunnelService('RalysndEmberService'), 'A: AWG prefix match is exact');

  // Happy path: two tunnels (one running, one stopped) + noise services.
  {
    const services = new Map([
      ['AmneziaWGTunnel$ember', { state: 4, stopAfter: 2 }],
      ['AmneziaWGTunnel$de', { state: 1 }],
      ['FirefoxVPNTun', { state: 4 }],
      ['SomeOtherService', { state: 4 }],
    ]);
    const tapCalls = [];
    const lines = [];
    // Combined run: the sc fake for sc.exe, a tapctl fake otherwise.
    const scCalls = [];
    const combined = UC.createCleanup({
      run: async (file, args) => {
        if (path.basename(String(file).replace(/\\/g, '/')).toLowerCase() === 'tapctl.exe') {
          tapCalls.push(args.join(' '));
          return { code: 0, stdout: '', stderr: '' };
        }
        return makeFakeSc(services, scCalls)(file, args);
      },
      log: (l) => lines.push(String(l)),
      scExe: 'C:\\Windows\\System32\\sc.exe', tapctlPath: '/fake/tapctl.exe',
      fsx: { statSync: () => ({}) },
      pollMs: 1, stopTimeoutMs: 60, goneTimeoutMs: 60,
    });
    const r = await combined.runCleanup({ deleteData: false });
    ok(r.ok && r.failures.length === 0, 'B: happy path ok', JSON.stringify(r.failures));
    ok(!services.has('AmneziaWGTunnel$ember') && !services.has('AmneziaWGTunnel$de'), 'B: both tunnels deleted');
    ok(services.has('FirefoxVPNTun') && services.has('SomeOtherService'), 'B: non-AWG services untouched');
    ok(tapCalls.length === 1 && tapCalls[0] === 'delete --name ' + UC.OVPN_ADAPTER_NAME, 'B: tapctl delete called once with the adapter name', tapCalls.join('|'));
    ok(scCalls.some((c) => c.includes('stop AmneziaWGTunnel$ember')), 'B: running tunnel was stop-proven before delete');
    const stopIdx = scCalls.findIndex((c) => c.includes('stop AmneziaWGTunnel$ember'));
    const delIdx = scCalls.findIndex((c) => c.includes('delete AmneziaWGTunnel$ember'));
    ok(stopIdx >= 0 && delIdx > stopIdx, 'B: stop precedes delete');
  }

  // Failure aggregation: one tunnel never stops, one lingers after
  // delete, one is fine — all three attempted, two failures named.
  {
    const services = new Map([
      ['AmneziaWGTunnel$stuck', { state: 4, neverStop: true }],
      ['AmneziaWGTunnel$linger', { state: 1, deleteLingers: true }],
      ['AmneziaWGTunnel$fine', { state: 1 }],
    ]);
    const { cleanup } = makeCleanup(services, {
      tapctlPath: '/nonexistent/tapctl.exe',
      fsx: { statSync: () => { throw new Error('ENOENT'); } },
    });
    const r = await cleanup.runCleanup({ deleteData: false });
    ok(!r.ok, 'C: aggregated failure makes ok=false');
    ok(r.failures.length === 2, 'C: exactly the two bad tunnels failed', JSON.stringify(r.failures));
    ok(r.failures.some((f) => f.includes('AmneziaWGTunnel$stuck')), 'C: stuck tunnel named');
    ok(r.failures.some((f) => f.includes('AmneziaWGTunnel$linger')), 'C: lingering tunnel named');
    ok(!services.has('AmneziaWGTunnel$fine'), 'C: the fine tunnel was still removed (aggregation, not abort)');
  }

  // tapctl failure is log-but-continue (R-43).
  {
    const services = new Map();
    const lines = [];
    const c = UC.createCleanup({
      run: async (file) => path.basename(String(file).replace(/\\/g, '/')).toLowerCase() === 'tapctl.exe'
        ? { code: 1, stdout: '', stderr: 'tapctl boom' }
        : { code: 0, stdout: '', stderr: '' },
      log: (l) => lines.push(String(l)),
      scExe: 'sc.exe', tapctlPath: '/fake/tapctl.exe',
      fsx: { statSync: () => ({}) },
      pollMs: 1, stopTimeoutMs: 20, goneTimeoutMs: 20,
    });
    const r = await c.runCleanup({ deleteData: false });
    ok(r.ok, 'D: tapctl failure does not fail cleanup');
    ok(lines.some((l) => l.includes('tapctl delete') && l.includes('continuing')), 'D: tapctl failure logged as continuing');
  }

  // Enumeration failure is an aggregated failure, not a throw.
  {
    const c = UC.createCleanup({
      run: async () => ({ code: 5, stdout: '', stderr: 'access denied' }),
      log: () => {}, scExe: 'sc.exe', tapctlPath: '/nope/tapctl.exe',
      fsx: { statSync: () => { throw new Error('ENOENT'); } },
      pollMs: 1, stopTimeoutMs: 20, goneTimeoutMs: 20,
    });
    const r = await c.runCleanup({ deleteData: false });
    ok(!r.ok && r.failures.some((f) => f.includes('list services')), 'E: sc query failure aggregated');
  }

  // BUILD 2055 (WS3/B1): the kill switch disarm duty. The
  // helper path resolves from installRoot as
  // <root>\core\ember-killswitch.exe (killswitch-helper.js's
  // staged path); it runs FIRST, before every other duty.
  {
    const ksCalls = [];
    const lines = [];
    const c = UC.createCleanup({
      run: async (file, args) => {
        if (path.basename(String(file).replace(/\\/g, '/')).toLowerCase() === 'ember-killswitch.exe') {
          ksCalls.push([String(file), args.slice()]);
          return { code: 0, stdout: '{"armed":false,"interfaceIndex":0}', stderr: '' };
        }
        return { code: 0, stdout: '', stderr: '' };
      },
      log: (l) => lines.push(String(l)),
      scExe: 'sc.exe', tapctlPath: '/nope/tapctl.exe',
      installRoot: '/fake/install',
      fsx: { statSync: () => ({}) },
      pollMs: 1, stopTimeoutMs: 20, goneTimeoutMs: 20,
    });
    const r = await c.runCleanup({ deleteData: false });
    const wantExe = path.join('/fake/install', 'core', 'ember-killswitch.exe');
    ok(r.ok, 'K: disarm happy path does not fail cleanup', JSON.stringify(r.failures));
    ok(ksCalls.length === 1 && ksCalls[0][0] === wantExe && JSON.stringify(ksCalls[0][1]) === '["disarm"]',
      'K: disarm runs the staged helper <installRoot>\\core\\ember-killswitch.exe with argv [disarm]', JSON.stringify(ksCalls));
    ok(lines.some((l) => l.includes('disarmed the kill switch')), 'K: successful disarm is logged');
  }

  // A failing disarm aggregates a failure exactly like the
  // AWG step: ok=false and the failure is named (the rules
  // are persistent — a silent pass would brick networking).
  {
    const c = UC.createCleanup({
      run: async (file) => path.basename(String(file).replace(/\\/g, '/')).toLowerCase() === 'ember-killswitch.exe'
        ? { code: 1, stdout: '', stderr: 'wfp boom' }
        : { code: 0, stdout: '', stderr: '' },
      log: () => {}, scExe: 'sc.exe', tapctlPath: '/nope/tapctl.exe',
      killswitchPath: '/fake/core/ember-killswitch.exe',
      fsx: { statSync: () => ({}) },
      pollMs: 1, stopTimeoutMs: 20, goneTimeoutMs: 20,
    });
    const r = await c.runCleanup({ deleteData: false });
    ok(!r.ok && r.failures.some((f) => f.includes('disarm the kill switch')),
      'K: a failing disarm aggregates a named failure', JSON.stringify(r.failures));
  }

  // A missing helper is a logged skip, NOT a failure
  // (pre-2055 installs have no helper and no rules).
  {
    const lines = [];
    const c = UC.createCleanup({
      run: async () => ({ code: 0, stdout: '', stderr: '' }),
      log: (l) => lines.push(String(l)),
      scExe: 'sc.exe', tapctlPath: '/nope/tapctl.exe',
      killswitchPath: '/fake/core/ember-killswitch.exe',
      fsx: { statSync: () => { throw new Error('ENOENT'); } },
      pollMs: 1, stopTimeoutMs: 20, goneTimeoutMs: 20,
    });
    const r = await c.runCleanup({ deleteData: false });
    ok(r.ok && r.failures.length === 0, 'K: a missing helper does not fail cleanup', JSON.stringify(r.failures));
    ok(lines.some((l) => l.includes('ember-killswitch') && l.includes('skipped')),
      'K: a missing helper is logged as skipped', lines.join('|'));
  }

  // Keep vs delete-data against real temp dirs.
  {
    const pd = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-pd-'));
    const emberDir = path.join(pd, 'Ralysnd Ember');
    const lanternDir = path.join(pd, 'Lantern');
    fs.mkdirSync(path.join(emberDir, 'wireguard'), { recursive: true });
    fs.writeFileSync(path.join(emberDir, 'warp.json'), '{}');
    fs.mkdirSync(lanternDir, { recursive: true });
    const base = {
      run: async () => ({ code: 0, stdout: '', stderr: '' }),
      log: () => {}, scExe: 'sc.exe', programData: pd,
      tapctlPath: '/nope/tapctl.exe',
      pollMs: 1, stopTimeoutMs: 20, goneTimeoutMs: 20,
    };
    const keep = await UC.createCleanup(base).runCleanup({ deleteData: false });
    ok(keep.ok && fs.existsSync(path.join(emberDir, 'warp.json')) && fs.existsSync(lanternDir),
      'F: keep removes nothing outside the install dir (warp.json + Lantern survive)');
    const del = await UC.createCleanup(base).runCleanup({ deleteData: true });
    ok(del.ok && !fs.existsSync(emberDir) && !fs.existsSync(lanternDir),
      'F: delete-data removes %ProgramData%\\Ralysnd Ember and %ProgramData%\\Lantern');
    fs.rmSync(pd, { recursive: true, force: true });
  }

  // Production entry shape: returns {ok, failures[]} and honours
  // an injected logger (the integrator wiring contract).
  {
    const r = await UC.runUninstallCleanup({
      deleteData: false, log: { log: () => {}, close: () => {} },
      run: async () => ({ code: 0, stdout: '', stderr: '' }),
      scExe: 'sc.exe', tapctlPath: '/nope/tapctl.exe', installRoot: '/x',
    });
    ok(r && r.ok === true && Array.isArray(r.failures), 'G: runUninstallCleanup({deleteData}) -> {ok, failures[]}');
  }
}

/* ---------- Inno + build-script source pins ---------- */
function sectionPins() {
  const iss = fs.readFileSync(path.join(winWork, 'app/windows/installer/firefox-vpn.iss'), 'utf8');
  const flat = iss.replace(/\r\n/g, '\n');
  ok(/PrivilegesRequired=admin/.test(flat), 'H: Inno is per-machine (PrivilegesRequired=admin)');
  ok(!/PrivilegesRequired=lowest/.test(flat), 'H: per-user lowest is gone');
  ok(/UsePreviousAppDir=no/.test(flat), 'H: UsePreviousAppDir is NOT relied on (§2.8 step 1)');
  ok(/CloseApplications=force/.test(flat), 'H: step 2 stop-the-app rule (CloseApplications=force)');
  ok(flat.includes('CurrentVersion\\Uninstall\\') && flat.includes('HKCU'), 'H: step 1 discovers the old install via the HKCU uninstall registration');
  ok(flat.includes('KeptDataIn'), 'H: step 1 KeptDataIn fallback locator kept');
  // The sequence order is pinned INSIDE PrepareToInstall's body
  // (the normative driver), not by definition order in the file.
  const prep = flat.slice(flat.indexOf('function PrepareToInstall'), flat.indexOf('// --- §2.8 step 7'));
  const iStop = prep.indexOf('StopServiceAndWait(EmberServiceName)');
  const iDelete = prep.indexOf('DeleteServiceRegistration(EmberServiceName)');
  const iMigrate = prep.indexOf('MigrateUserData');
  const iRemove = prep.indexOf('RemoveOldInstall');
  ok(iStop >= 0 && iDelete > iStop, 'H: §2.8 order — stop-prove (3) before delete-registration (4)');
  ok(iMigrate > iDelete, 'H: §2.8 order — delete-registration (4) before user-data migration (5)');
  ok(iRemove > iMigrate, 'H: §2.8 order — migration (5) before old-tree removal (6, point of no return)');
  ok(flat.indexOf('procedure InstallTunService') > flat.indexOf('function PrepareToInstall'), 'H: §2.8 order — new-tree service install (7) is a post-install step, after the PrepareToInstall sequence');
  ok(flat.includes('PointOfNoReturn'), 'H: the point of no return is named in the script');
  ok(flat.includes('ember-state.json') && flat.includes('ember-secrets.json'), 'H: step 5 verification names the store + vault files');
  ok(flat.includes('Robocopy'), 'H: step 5 migrates by COPY (robocopy), never move');
  // FIX 14 (2050 fix round 1) regression lock: CI run 20
  // (46615042550) — the RUNNING smoke variant's Setup exited
  // 7 (Inno: the Preparing to Install stage cannot proceed)
  // in ~3 s. Convicted by construction: MigrateUserData's
  // verification was an ABSOLUTE count equality
  // (CountFilesRecursive(Src) = CountFilesRecursive(Dst)),
  // but the destination {app}\user-data legitimately
  // PRE-CONTAINS files after a keep-uninstall (the STOPPED
  // variant's own preserved store: state+secrets+marker >= 3)
  // while the RUNNING variant's source seeds exactly 1 file —
  // 1 = 3 is false, so PrepareToInstall returned the
  // migration abort string. Pin the replacement shape:
  // per-file mirror presence (VerifyAllFilesCopied) + a
  // destination-count FLOOR, and the equality ABSENT from
  // MigrateUserData's body.
  const migrateBody = flat.slice(flat.indexOf('function MigrateUserData'), flat.indexOf('// --- §2.8 step 6'));
  ok(flat.includes('function VerifyAllFilesCopied(SrcDir, DstDir: String): Boolean'),
    'H: FIX14 — step 5 verification is per-file mirror presence (VerifyAllFilesCopied exists)');
  ok(migrateBody.includes('VerifyAllFilesCopied(Src, Dst)') && migrateBody.includes('CountFilesRecursive(Dst) >= CountFilesRecursive(Src)'),
    'H: FIX14 — MigrateUserData verifies per-file presence + a destination count floor (never fewer), not equality');
  ok(!migrateBody.includes('CountFilesRecursive(Src) = CountFilesRecursive(Dst)'),
    'H: FIX14 — the absolute Src=Dst count equality that aborted run 20 is gone from MigrateUserData');
  ok(!/ember-service\.exe'\), 'Ember service'/.test(flat) && !flat.includes("RunServiceInstall(ExpandConstant('{app}\\core\\ember-service.exe')"),
    'H: ember-service.exe install is gone from the sequence');
  ok(!/EmberServiceInstalled/.test(flat), 'H: the F-16c silent-install Ember-service guard is gone (premise retired)');
  // FIX 9 (2050 fix round 1) regression lock: CI run 15's ISCC
  // aborted with 'Unrecognized parameter name "var"' — the
  // global Pascal var block sat directly after the [Run]
  // comment with NO [Code] header, so ISCC read `var` as a
  // [Run] entry parameter. Pin the section structure itself.
  ok((flat.match(/^\[Code\]$/gm) || []).length === 1, 'H: exactly one [Code] section header (fix 9)');
  const iCode = flat.indexOf('\n[Code]\n');
  ok(iCode >= 0 && flat.indexOf('\nvar\n', iCode) > iCode, 'H: the global var block lives under [Code], not [Run] (fix 9)');
  const runSection = flat.slice(flat.indexOf('\n[Run]\n'), iCode);
  ok(!/^var$/m.test(runSection) && !/^const$/m.test(runSection), 'H: no Pascal var/const block stranded in [Run] (fix 9)');
  ok(/Raw: AnsiString/.test(flat) && flat.includes('LoadStringFromFile(FileName, Raw)'),
    'H: JsonLooksParseable loads via an AnsiString var — the LoadStringFromFile prototype in Unicode Inno 6 (fix 9)');
  ok(flat.includes('--uninstall-cleanup'), 'H: uninstall runs the app exe with --uninstall-cleanup');
  ok(flat.includes('--delete-data'), 'H: --delete-data rides only on the delete choice');
  const iCleanup = flat.indexOf('    RunUninstallCleanup;');
  const iAsk = flat.indexOf('DeleteAllData := AskDeleteAllData');
  ok(iAsk >= 0 && iCleanup > iAsk, 'H: keep/delete question asked once, before the cleanup consumes it');
  ok(flat.includes('ReRegisterOldService'), 'H: abort after step 4 re-registers the service from the still-present old binary');
  ok(flat.includes('RestartStoppedBundledServices'), 'H: abort before step 4 restarts still-registered services (2049 W7)');
  ok(flat.includes("RunServiceInstall(ExpandConstant('{app}\\core\\firefox-vpn-tun.exe')"), 'H: step 7 still installs FirefoxVPNTun (R-15)');

  // FIX 10 (2050 fix round 1) — TAP/wintun DRIVER PROVENANCE,
  // pinned so the verdict cannot drift silently: neither this
  // .iss nor 2049's (parity-220 @ f49cdc9 — same [Files] whole-
  // tree copy, same absence) installs any TAP-Windows6 or
  // wintun driver package (no pnputil/devcon/tapinstall, no
  // .inf), and the shipped openvpn bundle carries no driver
  // files either. The product's adapter is wintun; its driver
  // travels inside wintun.dll (fetch script, verbatim) and
  // installs on demand with adapter creation. Run 16's
  // `tapctl list` failure was therefore NOT an installer gap.
  ok(!/pnputil|devcon|tapinstall|\.inf\b|tap-windows/i.test(flat),
    'H: FIX10 — the .iss installs NO TAP-Windows6/wintun driver package (2049 parity: none existed there either)');
  const fetchScript = fs.readFileSync(path.join(winWork, 'scripts/fetch-windows-sidecars.ps1'), 'utf8');
  ok(fetchScript.includes('the Wintun driver travels') && fetchScript.includes('TAP-Windows6 / ovpn-dco driver packages are not'),
    'H: FIX10 — driver provenance pinned at the fetch script: wintun driver travels inside wintun.dll; TAP-Windows6/dco packages are not copied');

  const build = fs.readFileSync(path.join(winWork, 'scripts/build-windows.ps1'), 'utf8');
  ok(build.includes('openvpn\\tapctl.exe') && build.includes('openvpn\\wintun.dll'),
    'H: FIX10 — the package gate requires tapctl.exe + wintun.dll in the shipped openvpn folder (the whole adapter-provisioning bundle)');
  ok(/\[int\]\$BuildNumber = 2056/.test(build), 'I: BuildNumber default is 2056 (re-pinned per build, BUILD 2056)');
  ok(!build.includes('ember-service.exe" ./cmd/ember-service'), 'I: the Go service binary is no longer built into the package');
  ok(!build.includes('"$out\\core\\ember-service.exe"'), 'I: no smoke leg drives the retired service binary');
  ok(build.includes("'foundation2050-stub-test.cjs'") && build.includes("'installer2050-stub-test.cjs'"),
    'I: the 2050 suites are in the blocking stub list');
  ok(build.includes("'ur2050-stub-test.cjs'") && build.includes("@('urnetwork', 'urnetwork.exe'")
    && build.includes("urnetwork\\LICENSE"),
    'I: B-UR — the UR vendor-CLI lock is in the blocking stub list and urnetwork.exe + its MPL-2.0 LICENSE are REQUIRED sidecars in the package gate');
  ok(fetchScript.includes('b766b281186876896913fa6fa400e5d59f9dde754a6e6db47ab0e86c6a3e87e4')
    && fetchScript.includes('vendor\\urnetwork'),
    'I: B-UR — the fetch script copies the vendored URnetwork core under its pinned sha256 (a mismatch throws)');
  ok(build.includes('repair2050'), 'I: a marked place exists for repair2050* suites');
  ok(build.includes('EMBER_REGIONHOP_DEFAULTS_B64'), 'I: RegionHop defaults gate unchanged');
  ok(build.includes('Install-over-2049') || build.includes('install-over-2049'), 'I: the §2.8 install/upgrade smoke exists (S-1)');
  // FIX 12 (2050 fix round 1) regression lock: CI run 18
  // (46602092671) — fix 11's RUNNING variant registered the
  // real 2049 service through a single native argument
  // carrying the binPath assignment plus embedded escaped
  // quotes; the create returned exit 0 but StartService
  // FAILED 87 (the SCM refused the stored ImagePath). Pin
  // the proven shape: the STOPPED variant's own New-Service
  // -BinaryPathName form (path quoted inside the value, the
  // SCM API taking a plain string — no native argv quoting
  // surface), the old form ABSENT, and the stored-ImagePath
  // read-back wired into the failure throws so any
  // recurrence names the stored value verbatim.
  ok(build.includes('New-Service -Name RalysndEmberService -BinaryPathName "`"$seedSvcExe`""'),
    'I: FIX12 — the RUNNING variant registers via New-Service -BinaryPathName (the STOPPED variant proven shape), not a native create call');
  ok(!build.includes('sc.exe create'), 'I: FIX12 — no sc.exe create anywhere in the build script (the single-argument embedded-quote form is gone)');
  ok(!build.includes('"binPath='), 'I: FIX12 — no single-argument embedded-quote binPath assignment string remains');
  ok(build.includes('function Get-SmokeSvcImagePath') && build.includes('CurrentControlSet\\Services\\RalysndEmberService') && build.includes('ImagePath'),
    'I: FIX12 — the registration diagnostics read back the stored ImagePath (HKLM SYSTEM CurrentControlSet Services RalysndEmberService)');
  ok((build.match(/\(Get-SmokeSvcImagePath\)/g) || []).length >= 2,
    'I: FIX12 — the ImagePath read-back is attached to BOTH registration failure throws (create + start)');
  // FIX 14 (2050 fix round 1) regression lock, instrument
  // half: run 20's exit 7 was OPAQUE — the smoke invoked
  // Setup with no /LOG, so Inno's own log (which names the
  // failing Preparing-to-Install step) was discarded. Pin:
  // /LOG=<per-variant path> on ALL FOUR Inno invocations
  // (Setup + uninstaller, both variants), the log-tail
  // helper defined, its tail attached to all four failure
  // throws, and the RUNNING variant's seed-pipe stack
  // (writer/reader/pipe) disposed AFTER the parentage
  // verification and BEFORE the Setup launch (statement
  // order on the actual statements).
  ok((build.match(/"\/LOG=\$smoke(Setup|Unins)Log[12]"/g) || []).length === 4,
    'I: FIX14 — all four Inno invocations (Setup + uninstaller x both variants) carry /LOG=<per-variant path>');
  ok(build.includes('"/LOG=$smokeSetupLog1"') && build.includes('"/LOG=$smokeUninsLog1"') &&
     build.includes('"/LOG=$smokeSetupLog2"') && build.includes('"/LOG=$smokeUninsLog2"'),
    'I: FIX14 — each variant has its OWN Setup and uninstaller log path (stopped + running)');
  ok(build.includes('function Get-SmokeInnoLogTail') && build.includes('Get-Content $logPath -Tail 60'),
    'I: FIX14 — the Inno log-tail helper exists and reads the last 60 lines');
  ok((build.match(/\(Get-SmokeInnoLogTail \$smoke/g) || []).length === 4,
    'I: FIX14 — the log tail is attached to ALL FOUR Setup/uninstaller failure throws');
  const iParentage = build.indexOf('$seedChildProc.ExecutablePath -ne');
  const iDisposeWriter = build.indexOf('try { $script:seedWriter.Dispose() } catch {}', iParentage);
  const iDisposeReader = build.indexOf('try { $script:seedReader.Dispose() } catch {}', iParentage);
  const iSetup2 = build.indexOf('$smokeSetup2 = Start-Process');
  ok(iParentage >= 0 && iDisposeWriter > iParentage && iDisposeReader > iParentage && iSetup2 > iDisposeWriter && iSetup2 > iDisposeReader,
    'I: FIX14 — the seed-pipe writer+reader are disposed after the parentage verification and before the RUNNING Setup launch (order pin)');

  // FIX 15 (2050 fix round 1) regression lock: CI run 21
  // (46623009831) was GREEN IN SUBSTANCE — every gate passed
  // and the final Built lines printed — yet the Build step
  // exited 1 with no error text and no throw. The script had
  // NO terminal exit statement, so the GitHub Actions pwsh
  // step wrapper propagated the trailing $LASTEXITCODE,
  // which the success path leaves NON-ZERO BY DESIGN: the
  // smoke's sc.exe query absence assertions EXPECT 1060
  // (registration gone), and the smoke finally's best-effort
  // firefox-vpn-tun.exe uninstall is deliberately unchecked.
  // Every failure path in the script throws, so reaching the
  // end IS success — pin that the script says so, in its
  // exact terminal shape: the last statement is `exit 0`,
  // it is the ONLY exit statement in the script, and it
  // stands after the final Built lines with nothing after.
  const buildLines = build.replace(/\r\n/g, '\n').split('\n');
  const lastStmt = buildLines.filter((l) => l.trim() !== '' && !l.trim().startsWith('#')).pop();
  ok(lastStmt === 'exit 0',
    'I: FIX15 — build-windows.ps1 terminates with an explicit `exit 0` as its LAST statement (nothing after it)');
  ok((build.match(/^\s*exit\s/gm) || []).length === 1,
    'I: FIX15 — exactly one exit statement in build-windows.ps1 (the terminal exit 0; no earlier exit can mask a failure)');
  ok(build.indexOf('\nexit 0') > build.indexOf('Built {0}'),
    'I: FIX15 — the terminal exit 0 stands AFTER the final Built lines (success declared only once the artefacts exist)');

  const tomb = fs.readFileSync(path.join(winWork, 'scripts/update-installed-windows.ps1'), 'utf8');
  ok(tomb.includes('RETIRED'), 'J: update-installed-windows.ps1 is a tombstone (S-2)');
  ok(!tomb.includes('robocopy') && !tomb.includes('Robocopy'), 'J: the tombstone carries no alternate upgrade path');
}

(async () => {
  await sectionCleanup();
  sectionPins();
  console.log('installer2050: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
