'use strict';
/* BUILD 2050 — Workstream D (installer lane) stub locks.
 *
 * Covers:
 *  - R-42/R-43: electron/host/uninstall-cleanup.js driven against
 *    FAKED sc.exe / tapctl.exe (success + failure aggregation):
 *    AmneziaWGTunnel$* enumeration, stop-prove polling, delete,
 *    wait-gone, and keep-vs-delete-data semantics against real
 *    temp dirs.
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
    fs.mkdirSync(emberDir, { recursive: true }); // BUILD 2059: the cut's fixture swap (wireguard/warp.json -> ember-state.json) dropped the mkdir that created emberDir
    fs.writeFileSync(path.join(emberDir, 'ember-state.json'), '{}');
    fs.mkdirSync(lanternDir, { recursive: true });
    const base = {
      run: async () => ({ code: 0, stdout: '', stderr: '' }),
      log: () => {}, scExe: 'sc.exe', programData: pd,
      tapctlPath: '/nope/tapctl.exe',
      pollMs: 1, stopTimeoutMs: 20, goneTimeoutMs: 20,
    };
    const keep = await UC.createCleanup(base).runCleanup({ deleteData: false });
    ok(keep.ok && fs.existsSync(path.join(emberDir, 'ember-state.json')) && fs.existsSync(lanternDir),
      'F: keep removes nothing outside the install dir (ember-state.json + Lantern survive)');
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

  // BUILD 2061 (W-UNINSTALL, b): the cleanup writes its
  // aggregated failure list to
  // <installRoot>\uninstall-cleanup-failures.txt so Inno can
  // show it in the abort message instead of only an exit code
  // — and removes any stale copy at the start, so a shown list
  // is always this run's. A clean run writes no report. (Real
  // fs here: no fsx override, so the report file lands on
  // disk in a temp install root; the fake sc drives the
  // failing tunnel.)
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-report-'));
    const report = path.join(dir, 'uninstall-cleanup-failures.txt');
    const services = new Map([['AmneziaWGTunnel$stuck', { state: 4, neverStop: true }]]);
    const c = UC.createCleanup({
      run: makeFakeSc(services, []),
      log: () => {}, scExe: 'sc.exe', tapctlPath: '/nope/tapctl.exe',
      installRoot: dir,
      pollMs: 1, stopTimeoutMs: 20, goneTimeoutMs: 20,
    });
    const r = await c.runCleanup({ deleteData: false });
    ok(!r.ok, 'R: a failing cleanup is still ok=false with the report on', JSON.stringify(r.failures));
    ok(r.reportPath === report, 'R: the returned reportPath is <installRoot>\\uninstall-cleanup-failures.txt', String(r.reportPath));
    ok(fs.existsSync(report) && fs.readFileSync(report, 'utf8').includes('AmneziaWGTunnel$stuck'),
      'R: the failure report file names the stuck tunnel', fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '<absent>');
    // A clean run over a stale report removes it: an old list
    // is never shown for a new run.
    fs.writeFileSync(report, 'stale list from an earlier run');
    const c2 = UC.createCleanup({
      run: async () => ({ code: 0, stdout: '', stderr: '' }),
      log: () => {}, scExe: 'sc.exe', tapctlPath: '/nope/tapctl.exe',
      installRoot: dir,
      pollMs: 1, stopTimeoutMs: 20, goneTimeoutMs: 20,
    });
    const r2 = await c2.runCleanup({ deleteData: false });
    ok(r2.ok && !fs.existsSync(report) && r2.reportPath === null,
      'R: a clean run removes a stale failure report and returns no reportPath (no old list is ever shown)');
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // BUILD 2061 (SMOKE-TIMEOUT): a 'running …' line precedes
  // each duty, so the host log names the stalled duty the
  // next time a run hangs instead of ending in silence.
  {
    const services = new Map();
    const lines = [];
    const c = UC.createCleanup({
      run: makeFakeSc(services, []),
      log: (l) => lines.push(String(l)),
      scExe: 'sc.exe', tapctlPath: '/nope/tapctl.exe',
      fsx: { statSync: () => { throw new Error('ENOENT'); } },
      pollMs: 1, stopTimeoutMs: 20, goneTimeoutMs: 20,
    });
    const r = await c.runCleanup({ deleteData: false });
    ok(r.ok, 'T: per-duty log run still completes clean', JSON.stringify(r.failures));
    ok(lines.some((l) => l.includes('running kill-switch disarm')), 'T: the log names the kill-switch disarm before it runs');
    ok(lines.some((l) => l.includes('running AmneziaWG tunnel removal')), 'T: the log names the tunnel removal before it runs');
    ok(lines.some((l) => l.includes('running OpenVPN adapter removal')), 'T: the log names the adapter removal before it runs');
  }

  // BUILD 2061 (GATE, M4): a chatty helper must not make the
  // failure line (or the report file Inno shows) unbounded.
  // The kill-switch helper fails with 5,000 chars of stdout
  // and 5,000 of stderr; the aggregated failure line is
  // truncated to ~500 chars of output, and the report file
  // stays small.
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-trunc-'));
    const helper = path.join(dir, 'ember-killswitch.exe');
    fs.writeFileSync(helper, ''); // statProbe must see it exist
    const report = path.join(dir, 'uninstall-cleanup-failures.txt');
    const services = new Map();
    const scCalls = [];
    const c = UC.createCleanup({
      run: async (file, args) => {
        if (path.basename(String(file).replace(/\\/g, '/')).toLowerCase() === 'sc.exe') {
          return makeFakeSc(services, scCalls)(file, args);
        }
        return { code: 1, stdout: 'x'.repeat(5000), stderr: 'y'.repeat(5000) };
      },
      log: () => {}, scExe: 'sc.exe', tapctlPath: '/nope/tapctl.exe',
      killswitchPath: helper, installRoot: dir,
      pollMs: 1, stopTimeoutMs: 20, goneTimeoutMs: 20,
    });
    const r = await c.runCleanup({ deleteData: false });
    const disarmLine = r.failures.find((f) => f.startsWith('disarm the kill switch'));
    ok(!r.ok && !!disarmLine, 'R (GATE M4): a failing kill-switch disarm still aggregates a failure', JSON.stringify(r.failures));
    ok(disarmLine.length <= 600, 'R (GATE M4): the failure line is truncated (5,000+5,000 chars of helper output -> ' + disarmLine.length + ' chars)', disarmLine.length + ' chars');
    ok(!disarmLine.includes('yyyy'), 'R (GATE M4): the truncated line keeps the head of the output, not the tail');
    const reportText = fs.readFileSync(report, 'utf8');
    ok(reportText.length < 2000 && reportText.includes('disarm the kill switch'),
      'R (GATE M4): the failure report file stays small and still names the failure', reportText.length + ' bytes');
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* ---------- BUILD 2061 (SMOKE-TIMEOUT) regression locks ----------
 * CI run 48670392879 hung 14m36s inside unins000.exe's
 * unbounded Exec wait on the --uninstall-cleanup child: one
 * of the timeout-less execFile calls never returned. The fix
 * bounds both halves — the child spawn (30 s) and the whole
 * cleanup (120 s deadline) — and bounds the smoke's own wait
 * (300 s). These locks prove the bounds bite: a hung child is
 * killed at the timeout, a hung duty returns within the
 * deadline as a LOUD failure (ok=false, never a skip), and
 * the smoke's Inno invocations carry the bounded wait. */
async function sectionSmokeTimeout() {
  // defaultRun kills a hung child at the timeout: a sleeping
  // node child with a 200 ms timeout resolves in well under
  // 10 s as code -1 with 'timed out after' in stderr.
  {
    const t0 = Date.now();
    const r = await UC.defaultRun(process.execPath, ['-e', 'setTimeout(function(){},60000)'], { timeoutMs: 200 });
    const elapsed = Date.now() - t0;
    ok(r.code === -1, 'T: defaultRun kills a hung child at the timeout (code -1)', JSON.stringify(r));
    ok(String(r.stderr).includes('timed out after'), 'T: the timeout resolves with "timed out after" in stderr', String(r.stderr).slice(0, 200));
    ok(elapsed < 10000, 'T: the hung child resolves in ' + elapsed + ' ms (the 30 s production timeout is not waited out)');
    const fast = await UC.defaultRun(process.execPath, ['-e', ''], { timeoutMs: 5000 });
    ok(fast.code === 0, 'T: defaultRun still resolves a fast child as code 0', JSON.stringify(fast));
    ok(UC.DEFAULT_RUN_TIMEOUT_MS === 30000, 'T: the production per-spawn timeout is 30 s', String(UC.DEFAULT_RUN_TIMEOUT_MS));
    ok(UC.CLEANUP_DEADLINE_MS === 120000, 'T: the production cleanup deadline is 120 s', String(UC.CLEANUP_DEADLINE_MS));
  }
  // runCleanup returns within its deadline when a duty never
  // returns: the injected run never resolves, the 200 ms
  // deadline wins, and the result is a LOUD failure.
  {
    const lines = [];
    const t0 = Date.now();
    const c = UC.createCleanup({
      run: () => new Promise(() => {}), // never resolves: the hung-duty shape
      log: (l) => lines.push(String(l)),
      scExe: 'sc.exe', tapctlPath: '/nope/tapctl.exe',
      fsx: { statSync: () => { throw new Error('ENOENT'); } },
      cleanupDeadlineMs: 200,
      pollMs: 1, stopTimeoutMs: 20, goneTimeoutMs: 20,
    });
    const r = await c.runCleanup({ deleteData: false });
    const elapsed = Date.now() - t0;
    ok(r.ok === false, 'T: a hung duty returns ok=false (a timeout is a loud abort, never a skip)', JSON.stringify(r));
    ok(r.failures.length === 1 && r.failures[0].includes('timed out'), 'T: the deadline failure names the timeout', JSON.stringify(r.failures));
    ok(r.timedOut === true, 'T: the deadline result carries timedOut=true');
    ok(elapsed < 10000, 'T: the hung duty returns within the deadline (' + elapsed + ' ms, deadline 200 ms)');
    ok(lines.some((l) => l.includes('timed out')), 'T: the timeout is logged before the run returns');
  }
  // Source-level pins (FIX14 shape): the smoke's Inno
  // invocations carry the bounded wait, and the workflow
  // preserves the evidence a hang destroys.
  {
    const build = fs.readFileSync(path.join(winWork, 'scripts/build-windows.ps1'), 'utf8');
    ok(build.includes('function Wait-SmokeBoundedProcess'), 'T: the smoke bounded-wait helper exists (Wait-SmokeBoundedProcess)');
    ok(build.includes('$Proc.WaitForExit(300000)'), 'T: the bounded wait is WaitForExit(300000) — 300 s, .NET bool, PS 5.1 and PS 7');
    ok(!build.split('\n').filter((l) => !l.trim().startsWith('#')).some((l) => /Start-Process.*-Wait/.test(l)),
      'T: no Start-Process code line still carries an unbounded -Wait (comment mentions excluded)');
    ok(build.includes('Wait-SmokeBoundedProcess -Proc $smokeSetup -LogPath $smokeSetupLog1') &&
       build.includes('Wait-SmokeBoundedProcess -Proc $smokeUnins -LogPath $smokeUninsLog1'),
      'T: BOTH Inno invocations (Setup + uninstaller) go through the bounded wait');
    ok(build.includes("foreach ($name in 'unins000', 'Ralysnd Ember', 'firefox-vpn-core')"),
      'T: the timeout dump lists unins000 / Ralysnd Ember / firefox-vpn-core BY NAME');
    ok(build.includes('taskkill /F /T /PID $Proc.Id'),
      'T: the timeout kills the whole process tree (taskkill /F /T)');
    ok(build.includes('Get-SmokeInnoLogTail $LogPath'),
      'T: the timeout throw carries the Inno log tail');
    // Why 300 s, pinned in the comment itself so a later
    // edit cannot silently shrink the bound into a mask for
    // a slow-but-working uninstall: the old uninstall
    // completed in well under it on the 2060 green run, every
    // duty is bounded <=30 s, the cleanup deadline is 120 s,
    // and 300 s is 2.5x that deadline plus uninstaller
    // overhead.
    ok(build.includes('2.5x the 120 s deadline plus uninstaller overhead'),
      'T: the 300 s bound carries its rationale (2.5x the 120 s cleanup deadline + overhead — catches a hang, never a slow-but-working uninstall)');
    const workflow = fs.readFileSync(path.join(winWork, '.github/workflows/windows.yml'), 'utf8');
    ok((workflow.match(/if: always\(\)/g) || []).length >= 3,
      'T: the workflow has if: always() on Diagnostics AND both artifact uploads (a timed-out Smoke still uploads)');
    ok(workflow.includes('ember-windows-smoke-logs') && workflow.includes('ember2050-smoke-logs') &&
       workflow.includes('if-no-files-found: warn'),
      'T: the second always-run upload carries the smoke Inno logs ($env:TEMP\\ember2050-smoke-logs\\*.log, warn when absent)');
    ok(workflow.includes("foreach ($name in 'unins000', 'Ralysnd Ember', 'firefox-vpn-core')"),
      'T: Diagnostics lists unins000 / Ralysnd Ember / firefox-vpn-core BY NAME (not only top-15 CPU)');
    ok(workflow.includes('Inno smoke log tail'),
      'T: Diagnostics prints the Inno smoke-log tail');
  }
}

/* ---------- BUILD 2061 (FIX-LEG-HANG) regression locks ----------
 * CI run 48678853995 corrected the first diagnosis: the hang
 * was NOT the uninstall cleanup child (no uninstall log file
 * ever appeared, unins000.exe never started, the bounded
 * 300 s wait never printed). The hang was INSIDE the
 * `& node harness2061-uninstall-running-leg.cjs` invocation:
 * the leg printed PASS at 00:29:38 and then never returned,
 * because main() resolving does not exit Node while
 * spawnCaptured holds the live child handle + piped stdio.
 * These locks pin (a) the explicit process.exit(0) on the
 * leg's success path + the corrected SURVIVAL NOTE, (b) the
 * no-job-object / no-unref premises in spawnCaptured, (c)
 * the bounded leg wait in build-windows.ps1, and (d) the
 * mechanism itself, behaviourally, on Linux: a leg-shaped
 * spawn (long-lived child, piped stdio, detached:false, no
 * unref) + process.exit(0) exits promptly WHILE the child
 * survives — and the same shape WITHOUT the explicit exit
 * stays alive, proving the loop-hold is real.
 * BUILD 2061 (FIX-LEG-SURVIVAL, CI run 48685257881): (d)'s
 * survival half is REPLACED, not silently deleted — the
 * piped / detached:false / no-unref shape passes on Linux
 * and FAILS on Windows (the child is dead after the parent's
 * process.exit(0) on the runner), because on Windows a
 * non-detached child whose stdio is connected to the parent
 * does not survive the parent's exit (Node docs,
 * child_process options.detached). The behavioural proof
 * now pins the DAEMONIZE shape the leg actually uses
 * (detached:true + stdio:'ignore' + unref): that child
 * survives on both platforms as far as Linux can prove it.
 * The check itself is made Windows-correct: the alive probe
 * settles (polls up to 5 s, covering slow node startup on
 * the runner) and falls back to tasklist on win32 (the old
 * single process.kill(pid, 0) swallowed every error as
 * "dead"), and reaping uses taskkill /F /T on win32 (SIGKILL
 * is emulated there). The no-exit control is unchanged: it
 * still proves the loop-hold with the OLD piped shape,
 * because a parent that never exits holds its child either
 * way. What CI proves on Windows: the survival assertion
 * runs there too (same code, no Linux-only guard) — a
 * Windows-only spawn shape would be a trap, not a lock.
 * Residual (see spawnDetached): detached does not escape a
 * kill-on-close job object; the job teardown fires at step
 * end, not at parent exit, so it cannot explain the
 * mid-step 48685257881 failure. */
async function sectionLegHang() {
  const { spawn, execFile } = require('child_process');
  const leg = fs.readFileSync(path.join(__dirname, 'harness2061-uninstall-running-leg.cjs'), 'utf8');
  const hostLeg = fs.readFileSync(path.join(__dirname, 'harness2050-host-leg.cjs'), 'utf8');
  const build = fs.readFileSync(path.join(winWork, 'scripts/build-windows.ps1'), 'utf8');
  // (a) The success path exits explicitly, after the PASS print.
  {
    const passAt = leg.indexOf('uninstall-running leg: PASS');
    const exitAt = leg.indexOf('process.exit(0)', passAt);
    ok(passAt !== -1 && exitAt !== -1 && exitAt > passAt,
      'U: the leg calls process.exit(0) AFTER the PASS print on the success path (main() resolving alone never exits Node)');
    ok(leg.includes("process.stdout.write('uninstall-running leg: PASS"),
      'U: the PASS line is written with a flush callback, so it lands before process.exit(0) cuts the pipe');
    ok(!leg.includes('so the host keeps running after this leg exits'),
      'U: the old SURVIVAL NOTE claim (plain exit suffices) is gone');
    ok(leg.includes('launchDetachedPackagedHost(installRoot)') && !leg.includes('launchPackagedHost(installRoot)'),
      'U: the running leg launches through launchDetachedPackagedHost, not launchPackagedHost (the piped spawn shape is gone from this leg)');
    ok(leg.includes('FIX-LEG-SURVIVAL') && leg.includes('continue running after the parent exits') && leg.includes('file-backed stdio'),
      'U: the SURVIVAL NOTE names the real mechanism (detached + stdio-not-connected-to-the-parent + unref, per the Node docs rule) — the job-object premise is kept only as the disproved claim');
    ok(leg.includes('await pidAlive(host.hostPid)'),
      'U: the leg awaits pidAlive (the un-awaited check was vacuous — a Promise is truthy)');
    ok(leg.includes('await host.kill()'),
      'U: the failure path still kills the host before exit 1 (no stray process left)');
  }
  // (b) The premises in spawnCaptured, firsthand from source —
  // plus the daemonize shape in spawnDetached (FIX-LEG-SURVIVAL).
  {
    ok(hostLeg.includes("detached: false") && hostLeg.includes("stdio: ['ignore', 'pipe', 'pipe']"),
      'U: spawnCaptured spawns detached:false with piped stdio — the loop-hold shape');
    const capBody = hostLeg.slice(hostLeg.indexOf('function spawnCaptured'), hostLeg.indexOf('function spawnDetached'));
    ok(capBody.length > 0 && !capBody.includes('.unref('),
      'U: spawnCaptured never unrefs the child (no unref inside spawnCaptured — the first-launch leg still relies on the live handle)');
    ok(!/require\([^)]*job-object/.test(hostLeg) && !/require\([^)]*proc-manager/.test(hostLeg),
      'U: launchPackagedHost requires no job-object / proc-manager module — no kill-on-close job on this path (the one proc-manager mention is a comment, not a require)');
  }
  // (b2) The daemonize shape (FIX-LEG-SURVIVAL), firsthand from source.
  {
    const detBody = hostLeg.slice(hostLeg.indexOf('function spawnDetached'));
    ok(detBody.includes('detached: true') && detBody.includes("['ignore', outFd, errFd]"),
      'U: spawnDetached spawns detached:true with file-backed stdio (capture-file fds, no pipes held by the parent)');
    ok(detBody.includes('child.unref()'),
      'U: spawnDetached unrefs the child (the leg can exit while the host lives)');
    ok(!detBody.includes('.pipe(') && detBody.includes('fs.openSync(capturePath'),
      'U: spawnDetached pipes NOTHING (no .pipe() — the FIX-5 capture survives via the file fds, not via pipes)');
    ok(hostLeg.includes('spawnDetached(exe, HOST_LAUNCH_ARGS') && hostLeg.includes('spawnCaptured(exe, HOST_LAUNCH_ARGS'),
      'U: launchDetachedPackagedHost spawns through spawnDetached AND launchPackagedHost still spawns through spawnCaptured (the first-launch shape is untouched)');
    ok(hostLeg.includes('launchDetachedPackagedHost') && hostLeg.includes('spawnDetached, HOST_LAUNCH_ARGS'),
      'U: spawnDetached + launchDetachedPackagedHost are exported (the running leg can use them)');
  }
  // (c) The smoke bounds the leg invocation.
  {
    ok(build.includes('function Wait-SmokeBoundedLeg'),
      'U: the smoke has a bounded-leg helper (Wait-SmokeBoundedLeg)');
    ok(build.includes('$Proc.WaitForExit(180000)'),
      'U: the leg bound is WaitForExit(180000) — 180 s');
    ok(build.includes('3x that budget'),
      'U: the 180 s bound carries its rationale (3x the 60 s host-surface timeout — catches a hang, never a slow launch)');
    ok(build.includes('Wait-SmokeBoundedLeg -Proc $smokeLeg'),
      'U: the uninstall-running leg invocation goes through the bounded wait');
    ok(!build.split('\n').filter((l) => !l.trim().startsWith('#')).some((l) => l.includes('& node') && l.includes('harness2061-uninstall-running-leg.cjs')),
      'U: no bare `& node harness2061-uninstall-running-leg.cjs` invocation remains (the form that hung run 48678853995)');
    ok(build.includes("SMOKE: $Label TIMED OUT after 180 s (bounded wait)"),
      'U: the leg timeout throws LOUDLY (never a silent skip)');
    // The leg's stderr print must be null-safe: Get-Content
    // -Raw returns $null for an EMPTY file, and .Trim() on
    // $null throws — run 48688627495 died exactly here, one
    // second after the leg PASSED with empty stderr, before
    // the uninstall ever started. Read once into a variable
    // and guard the .Trim() behind a truthiness check.
    ok(!build.includes('(Get-Content $smokeLegErr -Raw).Trim()'),
      'U: no .Trim() is called directly on Get-Content -Raw of the leg stderr (empty file yields $null)');
    ok(build.includes('$legErrText = if (Test-Path $smokeLegErr)') &&
      build.includes("if ($legErrText -and $legErrText.Trim() -ne '')"),
      'U: the leg stderr is read once into $legErrText and .Trim() is guarded by truthiness');
  }
  // (d) Behavioural proof of the mechanism, Linux-runnable.
  // FIX-LEG-SURVIVAL: the parent now uses the DAEMONIZE shape
  // (detached:true + stdio:'ignore' + unref) — exactly the
  // shape spawnDetached gives the running leg. The OLD piped /
  // detached:false parent is NOT kept as a survival assertion:
  // it passes on Linux and fails on Windows (run 48685257881),
  // so asserting on it would be a trap, not a lock.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2061-leghang-'));
  try {
    const parentWithExit = path.join(dir, 'parent-exit.cjs');
    fs.writeFileSync(parentWithExit,
      "'use strict';\n" +
      "const { spawn } = require('child_process');\n" +
      "const child = spawn(process.execPath, ['-e', 'setInterval(function(){},1000)'],\n" +
      "  { stdio: 'ignore', detached: true });\n" +
      "child.on('error', (e) => { process.stdout.write('SPAWN_ERROR=' + e.message + '\\n', () => process.exit(1)); });\n" +
      "child.unref();\n" +
      "process.stdout.write('CHILD_PID=' + child.pid + '\\n', () => process.exit(0));\n");
    const parentNoExit = path.join(dir, 'parent-noexit.cjs');
    fs.writeFileSync(parentNoExit,
      "'use strict';\n" +
      "const { spawn } = require('child_process');\n" +
      "const child = spawn(process.execPath, ['-e', 'setInterval(function(){},1000)'],\n" +
      "  { stdio: ['ignore', 'pipe', 'pipe'], detached: false });\n" +
      "console.log('CHILD_PID=' + child.pid);\n");
    // Windows-correct liveness: process.kill(pid, 0) alone
    // swallows every error as "dead"; on win32 a tasklist
    // probe is the second opinion, and the check settles
    // (polls up to 5 s) instead of firing once at the instant
    // the parent exits, when node startup on the runner may
    // still be in flight. Reaping is taskkill /F /T on win32
    // (SIGKILL is emulated there and kills only the pid, not
    // the tree).
    const aliveNow = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const aliveTasklist = (pid) => new Promise((resolve) => {
      execFile('tasklist.exe', ['/FI', 'PID eq ' + pid, '/NH'], { windowsHide: true },
        (err, stdout) => resolve(!err && String(stdout).includes(String(pid))));
    });
    const alive = async (pid) => aliveNow(pid) || (process.platform === 'win32' && await aliveTasklist(pid));
    const waitAlive = async (pid, ms) => {
      const t0 = Date.now();
      for (;;) {
        if (await alive(pid)) return true;
        if (Date.now() - t0 > ms) return false;
        await new Promise((r) => setTimeout(r, 250));
      }
    };
    const reap = async (pid) => {
      if (process.platform === 'win32') {
        await new Promise((r) => execFile('taskkill.exe', ['/F', '/T', '/PID', String(pid)], { windowsHide: true }, () => r()));
      } else { try { process.kill(pid, 'SIGKILL'); } catch {} }
      const t0 = Date.now();
      while (await alive(pid) && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 250));
    };
    // With process.exit(0): the parent exits promptly AND the
    // child survives it (the fix's whole mechanism).
    {
      const t0 = Date.now();
      const out = await new Promise((resolve, reject) => {
        execFile(process.execPath, [parentWithExit], { timeout: 10000 }, (e, stdout) => {
          if (e) reject(e); else resolve(String(stdout));
        });
      });
      const elapsed = Date.now() - t0;
      ok(!out.includes('SPAWN_ERROR='),
        'U: the daemonize parent reports no spawn error (a spawn failure is observed now, never silent)', out.slice(0, 200));
      const m = out.match(/CHILD_PID=(\d+)/);
      ok(m !== null, 'U: the daemonize parent reports its child pid', out.slice(0, 200));
      const childPid = m ? Number(m[1]) : 0;
      ok(elapsed < 10000, 'U: the daemonize parent exits promptly with process.exit(0) (' + elapsed + ' ms)');
      ok(childPid > 0 && (await waitAlive(childPid, 5000)),
        'U: the child SURVIVES the parent process.exit(0) (pid ' + childPid + ' alive after the parent exited — settle-polled up to 5 s, tasklist-backed on win32)');
      if (childPid > 0) await reap(childPid);
      ok(!(await alive(childPid)), 'U: the surviving child is reaped by the test afterwards (taskkill /F /T on win32 — no stray process left)');
    }
    // Without process.exit(0): the same shape stays alive —
    // the loop-hold is real, not hypothetical.
    {
      const p = spawn(process.execPath, [parentNoExit], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      if (p.stdout) p.stdout.on('data', (d) => { out += String(d); });
      await new Promise((r) => setTimeout(r, 3000));
      const stillRunning = p.exitCode === null && p.signalCode === null;
      const m = out.match(/CHILD_PID=(\d+)/);
      const childPid = m ? Number(m[1]) : 0;
      ok(stillRunning,
        'U: WITHOUT process.exit(0) the leg-shaped parent is STILL RUNNING after 3 s (the event loop is held by the live child — this is the 48678853995 hang)');
      p.kill('SIGKILL');
      if (childPid > 0) await reap(childPid);
      ok(!(await alive(childPid)), 'U: the no-exit control child is reaped afterwards (no stray process left)');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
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
  // BUILD 2061 (W-UNINSTALL): the uninstaller closes the
  // running app BEFORE the cleanup gates run
  // (CloseApplications=force is install-only — the v2059
  // uninstaller never did), stop-proves the TUN service
  // before its uninstall verb, and surfaces the cleanup's
  // aggregated failure list in the abort message instead of
  // only an exit code.
  const unins = flat.slice(flat.indexOf('procedure CurUninstallStepChanged'));
  ok(unins.indexOf('StopRunningApp;') >= 0 && unins.indexOf('StopRunningApp;') < unins.indexOf('RunUninstallCleanup;'),
    'U: usUninstall stops the running app before the cleanup gates run');
  ok(unins.indexOf('RunUninstallCleanup;') < unins.indexOf('RemoveTunService;'),
    'U: cleanup still runs before the TUN service removal');
  ok(flat.includes('taskkill /IM') && flat.includes('taskkill /F /IM'),
    'U: the app stop tries a graceful close (WM_CLOSE) first, then taskkill /F');
  ok(flat.includes("'The running ' + What + ' did not stop") && flat.includes("AbortStillRunning('Ralysnd Ember process')"),
    'U: a process that will not stop aborts the uninstall loudly instead of deleting under a live tunnel');
  const rmTun = flat.slice(flat.indexOf('procedure RemoveTunService'), flat.indexOf('procedure RemoveTunService') + 2500);
  ok(rmTun.indexOf('StopServiceAndWait(TunServiceName)') >= 0 && rmTun.indexOf('StopServiceAndWait(TunServiceName)') < rmTun.indexOf('RunServiceUninstall'),
    'U: the TUN service is stop-proved before its uninstall verb runs');
  ok(flat.includes('uninstall-cleanup-failures.txt') && flat.includes('function ReadCleanupFailureReport'),
    'U: the cleanup failure list is read back into the abort message (not only an exit code)');
  ok(flat.includes("RunServiceUninstall(ExpandConstant('{app}\\{#AppExe}'), 'uninstall cleanup'"),
    'U: the cleanup verb still runs the app exe with --uninstall-cleanup');
  // BUILD 2061 (GATE, B1): the forced app kill takes /T on the
  // SAME invocation as /F (a later /T has no tree left to walk),
  // and the detached Mozilla core is killed explicitly and
  // proved gone — a live core holds a live Mozilla tunnel over
  // files the uninstall is about to delete (R-41).
  ok(flat.includes('/C taskkill /F /T /IM "\' + AppExeName + \'"'),
    'U (GATE B1): the forced app kill is taskkill /F /T (tree kill includes the detached Mozilla core)');
  ok(flat.includes("CoreExeName = 'firefox-vpn-core.exe'") && flat.includes('WaitForCoreGone(10)') &&
    flat.includes('/C taskkill /F /IM "\' + CoreExeName + \'"'),
    'U (GATE B1): StopRunningApp explicitly kills firefox-vpn-core.exe and proves it gone before the gates run');
  ok(flat.includes("AbortStillRunning('Mozilla core (firefox-vpn-core.exe)')") && flat.includes("'The running ' + What + ' did not stop"),
    'U (GATE B1): a Mozilla core that will not stop aborts the uninstall loudly instead of deleting under a live tunnel');
  // BUILD 2061 (GATE, M3): the app + core are re-checked in
  // the gap between StopRunningApp and the cleanup gates, so a
  // respawn aborts with the still-running message, not a
  // confusing cleanup abort.
  {
    const betweenStopAndCleanup = unins.slice(unins.indexOf('StopRunningApp;'), unins.indexOf('RunUninstallCleanup;'));
    ok(betweenStopAndCleanup.includes('AppProcessRunning') && betweenStopAndCleanup.includes('CoreProcessRunning'),
      'U (GATE M3): the app + core are re-checked immediately before the cleanup gates run');
  }
  // BUILD 2061 (GATE, H2): Inno deletes any stale failure
  // report BEFORE invoking the cleanup verb — the cleanup
  // removes its own stale copy only when it actually starts,
  // so a child that dies on launch would otherwise show an
  // earlier run's list as this run's diagnosis.
  {
    const runCleanup = flat.slice(flat.indexOf('procedure RunUninstallCleanup'), flat.indexOf('procedure RemoveTunService'));
    ok(runCleanup.indexOf('DeleteFile(ExpandConstant') >= 0 &&
      runCleanup.indexOf('DeleteFile(ExpandConstant') < runCleanup.indexOf('RunServiceUninstall'),
      'U (GATE H2): the stale failure report is deleted before the cleanup verb runs');
  }
  // BUILD 2061 (GATE, M4/L4): each shown failure line is
  // capped (a line carrying unbounded helper output must not
  // make the message box enormous) and blank lines are not
  // counted in the "... and N more" total.
  ok(flat.includes("if Length(Lines[I]) > 200 then") && flat.includes("Lines[I] := Copy(Lines[I], 1, 200) + '…'"),
    'U (GATE M4): ReadCleanupFailureReport caps each shown failure line at 200 chars');
  ok(flat.includes('Total := Total + 1'),
    'U (GATE L4): the failure-report overflow count counts non-empty lines only');
  // BUILD 2061 (GATE, L5): after taskkill /F has failed, the
  // abort message leads with the actionable advice (restart
  // Windows) instead of asking the user to close an app that
  // just proved unclosable.
  ok(flat.includes('Restart Windows and run the uninstall again — '),
    'U (GATE L5): the still-running abort message leads with restart Windows');
  ok(flat.includes('ReRegisterOldService'), 'H: abort after step 4 re-registers the service from the still-present old binary');
  ok(flat.includes('RestartStoppedBundledServices'), 'H: abort before step 4 restarts still-registered services (2049 W7)');
  ok(flat.includes("RunServiceInstall(ExpandConstant('{app}\\core\\firefox-vpn-tun.exe')"), 'H: step 7 still installs FirefoxVPNTun (R-15)');

  // FIX 10 (2050 fix round 1) — TAP/wintun DRIVER PROVENANCE,
  // pinned so the verdict cannot drift silently: neither this
  // .iss nor 2049's (parity-220 @ f49cdc9 — same [Files] whole-
  // tree copy, same absence) installs any TAP-Windows6 or
  // wintun driver package (no pnputil/devcon/tapinstall, no
  // .inf). The product's adapter is wintun; its driver travels
  // as wintun.dll — the fetch script's own words (verbatim):
  // "the Microsoft-signed driver DLL from the official Wintun
  // distribution — the only supported way of distributing it".
  // BUILD 2059: the fetch script's old FIX10 sentences ("the
  // Wintun driver travels", "TAP-Windows6 / ovpn-dco driver
  // packages are not") died with the OpenVPN section in the
  // engine cut, so the check now pins the script's CURRENT
  // wording plus the ABSENCE of any TAP/dco driver fetch —
  // no deleted-engine wording is reintroduced into the script.
  // Run 16's `tapctl list` failure was therefore NOT an
  // installer gap.
  ok(!/pnputil|devcon|tapinstall|\.inf\b|tap-windows/i.test(flat),
    'H: FIX10 — the .iss installs NO TAP-Windows6/wintun driver package (2049 parity: none existed there either)');
  const fetchScript = fs.readFileSync(path.join(winWork, 'scripts/fetch-windows-sidecars.ps1'), 'utf8');
  ok(fetchScript.includes('the Microsoft-signed driver') && !/TAP-Windows6|ovpn-dco|tap-windows|pnputil/i.test(fetchScript),
    'H: FIX10 — driver provenance pinned at the fetch script: wintun travels as the signed driver DLL; no TAP-Windows6/dco driver packages are fetched');
  /* BUILD 2059 Phase 3 (D-21): the lanternd build injects the
   * version string the binary otherwise reports as "dev"
   * (common/constants.go injection point). Pin the ldflag
   * verbatim — dropping it silently reverts the binary's
   * self-identification to dev with no build failure. */
  ok(/-X github\.com\/getlantern\/radiance\/common\.Version=v10\.0\.5-beta\.1/.test(fetchScript),
    'H: D-21 — the lanternd build passes the Version ldflag (v10.0.5-beta.1)');
  /* BUILD 2059 Phase 3 (D-20/D-24): the dead lantern-bridge
   * (stale novpn header, private-server legs) and its legacy
   * tools/radiance-src tree are DELETED — no build step, test
   * or script may reference either again. */
  ok(!fs.existsSync(path.join(winWork, 'lantern-bridge')),
    'H: D-20 — lantern-bridge/ is deleted (dead code, stale novpn header)');
  ok(!fs.existsSync(path.join(winWork, 'tools', 'radiance-src')),
    'H: D-24 — tools/radiance-src is deleted with the bridge (unpinned legacy tree)');
  /* (No fetch-script text lock for the bridge: the script's
   * historical comment still names it — "The 2040 novpn build
   * + lantern-bridge stdio shim are gone" — which is true
   * record, not a reference. The $radianceSrcDir variable
   * that pointed at the legacy tree is deleted with it.) */
  ok(!/\$radianceSrcDir/.test(fetchScript),
    'H: D-24 — the fetch script defines no $radianceSrcDir variable anymore');

  const build = fs.readFileSync(path.join(winWork, 'scripts/build-windows.ps1'), 'utf8');
  ok(/\[int\]\$BuildNumber = 2063/.test(build), 'I: BuildNumber default is 2063 (re-pinned per build, BUILD 2063 W-F)');
  ok(!build.includes('ember-service.exe" ./cmd/ember-service'), 'I: the Go service binary is no longer built into the package');
  ok(!build.includes('"$out\\core\\ember-service.exe"'), 'I: no smoke leg drives the retired service binary');
  ok(build.includes("'foundation2050-stub-test.cjs'") && build.includes("'installer2050-stub-test.cjs'"),
    'I: the 2050 suites are in the blocking stub list');
  ok(build.includes('repair2050'), 'I: a marked place exists for repair2050* suites');
  ok(build.includes('Install-over-2049') || build.includes('install-over-2049'), 'I: the §2.8 install/upgrade smoke exists (S-1)');
  /* FIX 12 (2050 fix round 1) regression lock — BUILD 2059:
   * the RUNNING variant is RETIRED with the service, so its
   * registration pins are dead. What remains is the STOPPED
   * variant's own New-Service -BinaryPathName form (the
   * svchost.exe placeholder registration, path quoted inside
   * the value — no native argv quoting surface), and the old
   * single-argument embedded-quote form ABSENT. The
   * stored-ImagePath read-back (Get-SmokeSvcImagePath) died
   * with the RUNNING variant's create/start throws. */
  ok(build.includes('New-Service -Name RalysndEmberService -BinaryPathName'),
    'I: FIX12 — the STOPPED variant registers via New-Service -BinaryPathName, not a native create call');
  ok(!build.includes('sc.exe create'), 'I: FIX12 — no sc.exe create anywhere in the build script (the single-argument embedded-quote form is gone)');
  ok(!build.includes('"binPath='), 'I: FIX12 — no single-argument embedded-quote binPath assignment string remains');
  /* FIX 14 (2050 fix round 1) regression lock, instrument
   * half — BUILD 2059: only the STOPPED variant's two Inno
   * invocations remain (Setup + uninstaller), each carrying
   * its own /LOG path; the log-tail helper + tail-on-throw
   * pins hold for those two. The RUNNING variant's Log2
   * paths and seed-pipe disposal order pin died with it. */
  ok((build.match(/"\/LOG=\$smoke(Setup|Unins)Log1"/g) || []).length === 2,
    'I: FIX14 — both remaining Inno invocations (STOPPED Setup + uninstaller) carry /LOG=<per-variant path>');
  ok(build.includes('"/LOG=$smokeSetupLog1"') && build.includes('"/LOG=$smokeUninsLog1"') &&
     !build.includes('smokeSetupLog2') && !build.includes('smokeUninsLog2'),
    'I: FIX14 — the STOPPED variant has its own Setup and uninstaller log paths; no RUNNING-variant Log2 paths remain');
  ok(build.includes('function Get-SmokeInnoLogTail') && build.includes('Get-Content $logPath -Tail 60'),
    'I: FIX14 — the Inno log-tail helper exists and reads the last 60 lines');
  ok((build.match(/\(Get-SmokeInnoLogTail \$smoke/g) || []).length === 2,
    'I: FIX14 — the log tail is attached to BOTH Setup/uninstaller failure throws');
  /* BUILD 2061 (W-UNINSTALL): the install-over smoke covers
   * uninstall-with-app-running — the v2060 verdict's blocked
   * uninstall. The app is left running by the 2061 leg, a
   * dummy AmneziaWGTunnel$* service is registered, and the
   * silent uninstall must close the app and remove the tunnel
   * itself. The pre-uninstall process assertion is the
   * coverage proof (a host that died on its own fails loudly
   * instead of silently skipping the variant); the FIX12
   * no-sc.exe-create pin above still holds — the dummy is
   * registered with New-Service -BinaryPathName. */
  ok(build.includes('harness2061-uninstall-running-leg.cjs'),
    'I: 2061 — the smoke leaves the app running via the 2061 leg before the silent uninstall');
  ok(build.includes("New-Service -Name 'AmneziaWGTunnel$smoke2061'"),
    'I: 2061 — the smoke registers a dummy AmneziaWGTunnel$smoke2061 service (New-Service form, FIX12)');
  ok(build.includes("if (-not (Get-Process 'Ralysnd Ember' -ErrorAction SilentlyContinue)) { throw 'SMOKE 2061: the app process is not running before the uninstall"),
    'I: 2061 — the smoke asserts the app IS running before the uninstall (coverage proof, never a silent skip)');
  ok(build.includes("if (Get-Process 'Ralysnd Ember' -ErrorAction SilentlyContinue) { throw 'SMOKE 2061: the app process survived the uninstall"),
    'I: 2061 — the smoke asserts the uninstaller closed the running app');
  ok(build.includes("if ($LASTEXITCODE -ne 1060) { throw 'SMOKE 2061: the dummy AmneziaWGTunnel$smoke2061 service survived the uninstall"),
    'I: 2061 — the smoke asserts the cleanup removed the dummy AmneziaWG tunnel (sc query 1060)');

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
  await sectionSmokeTimeout();
  await sectionLegHang();
  sectionPins();
  console.log('installer2050: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
