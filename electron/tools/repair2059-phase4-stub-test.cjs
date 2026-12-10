'use strict';
/* BUILD 2059 Phase 4 — PC-problem fix locks (P1/P2/P3):
 *   D-01 kill switch reboot-clears (static WFP rules, no
 *       FWPM_*_FLAG_PERSISTENT set anywhere);
 *   D-02 FirefoxVPNTun demand-start (StartManual + the
 *       on-demand sc.exe start seam in tun-manager.js);
 *   D-29 converge steps 4 (stranded-TUN observer) + 5 (AWG
 *       residue enumeration) wired;
 *   P2/P3 one-time settings migration (startOnBoot +
 *       autoConnect forced false once);
 *   installer orphan sweep (S2.8 step 4b) + abort path never
 *       re-creates an auto-start service;
 *   quit-settle WG/WARP stop MOOT after the cut (no WG/WARP
 *       driver survives — locked as "no manager reference").
 *   Fix round (run 48486618392, §I): the TierB legs that spawn
 *       the REAL bridge ((iv) + (xvi)) must wire the REAL
 *       win-service seam into their TunManager, as main.js
 *       does — a seam-less leg dies on the registered-but-
 *       STOPPED service converge step 4 leaves behind.
 * The SCM is a scripted fake (services table + sc.exe verbs);
 * the Go changes are source-locked here (no Go toolchain on
 * Linux — compile proof is Windows CI TierB) and behaviour-
 * locked there. Exit code is the gate. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const hostDir = path.join(__dirname, '..', 'host');
const { createWinService, parseServiceEntries, parseServiceBinaryPath,
  stripBinaryPathQuotes, TUN_SERVICE_NAME, SERVICE_STATE } = require(path.join(hostDir, 'win-service'));
const { TunManager } = require(path.join(hostDir, 'tun-manager'));
const { buildConvergeDeps, CONVERGE_ABSENT_SEAMS } = require(path.join(hostDir, 'integration'));
const { Converge } = require(path.join(hostDir, 'converge'));

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};

function stateWord(s) {
  return { 1: 'STOPPED', 2: 'START_PENDING', 3: 'STOP_PENDING', 4: 'RUNNING' }[s] || 'UNKNOWN';
}

/* A scripted SCM: services table { name: { state, binaryPath,
 * neverStart?, neverStop? } }; run(file, args) answers the sc.exe
 * verbs the seam issues, mutating state like the real SCM. */
function fakeScm(initial) {
  const services = new Map(Object.entries(initial || {}));
  const calls = [];
  async function run(file, args) {
    calls.push(args.join(' '));
    const [verb, name] = args;
    if (verb === 'query' && args[1] === 'state=' && args[2] === 'all') {
      let out = '';
      for (const [n, s] of services) {
        out += 'SERVICE_NAME: ' + n + '\r\n        TYPE               : 10  WIN32_OWN_PROCESS\r\n        STATE              : ' + s.state + '  ' + stateWord(s.state) + '\r\n\r\n';
      }
      return { code: 0, stdout: out, stderr: '' };
    }
    if (verb === 'query') {
      const s = services.get(name);
      if (!s) return { code: 1060, stdout: '', stderr: '' };
      return { code: 0, stdout: 'SERVICE_NAME: ' + name + '\r\n        STATE              : ' + s.state + '  ' + stateWord(s.state) + '\r\n', stderr: '' };
    }
    if (verb === 'qc') {
      const s = services.get(name);
      if (!s) return { code: 1060, stdout: '', stderr: '' };
      return { code: 0, stdout: 'SERVICE_NAME: ' + name + '\r\n        BINARY_PATH_NAME   : ' + (s.binaryPath || '') + '\r\n', stderr: '' };
    }
    if (verb === 'start') {
      const s = services.get(name);
      if (!s) return { code: 1060, stdout: '', stderr: '' };
      if (s.neverStart) return { code: 0, stdout: '', stderr: '' }; // accepted, never RUNNING
      s.state = 4;
      return { code: 0, stdout: '', stderr: '' };
    }
    if (verb === 'stop') {
      const s = services.get(name);
      if (!s) return { code: 1060, stdout: '', stderr: '' };
      if (s.neverStop) return { code: 0, stdout: '', stderr: '' };
      s.state = 1;
      return { code: 0, stdout: '', stderr: '' };
    }
    if (verb === 'delete') {
      if (!services.has(name)) return { code: 1060, stdout: '', stderr: '' };
      services.delete(name);
      return { code: 0, stdout: '', stderr: '' };
    }
    return { code: 1, stdout: '', stderr: 'unknown verb ' + verb };
  }
  return { services, calls, run };
}

function fastWinService(scm, log) {
  return createWinService({ run: scm.run, log: log || { log: () => {} },
    pollMs: 0, startTimeoutMs: 50, stopTimeoutMs: 50, goneTimeoutMs: 50,
    sleep: () => Promise.resolve() });
}

function fakeProc() {
  const f = {
    spawns: [], hooks: [], states: new Map(), stopPIDCalls: [],
    addLineHook(h) { f.hooks.push(h); },
    async start(spec) {
      f.spawns.push(spec);
      f.states.set(spec.name, { name: spec.name, running: true, pid: 4242, exitCode: -1, exited: false });
      return Object.assign({}, f.states.get(spec.name));
    },
    state(name) {
      return f.states.get(name) || { name, running: false, exitCode: -1, exited: false };
    },
    async stopPID(name, pid) {
      f.stopPIDCalls.push({ name, pid });
      const rec = f.states.get(name);
      if (!rec || rec.pid !== pid) return { state: rec || { name, running: false, exitCode: -1, exited: false }, stopped: false };
      rec.running = false; rec.exited = true; rec.exitCode = 0;
      return { state: Object.assign({}, rec), stopped: true };
    },
    line(name, stream, line) { for (const h of f.hooks) h(name, stream, line); },
  };
  return f;
}

async function main() {
  const winWork = path.join(__dirname, '..', '..');
  const read = (rel) => fs.readFileSync(path.join(winWork, rel), 'utf8');

  /* ---- A. win-service parsers (pure) ---- */
  {
    const out = 'SERVICE_NAME: FirefoxVPNTun\r\n        STATE              : 4  RUNNING\r\n\r\n' +
      'SERVICE_NAME: AmneziaWGTunnel$warp\r\n        STATE              : 1  STOPPED\r\n\r\n' +
      'SERVICE_NAME: Other\r\n        TYPE               : 10  WIN32_OWN_PROCESS\r\n';
    const entries = parseServiceEntries(out);
    ok(entries.length === 3 && entries[0].name === 'FirefoxVPNTun' && entries[0].state === 4 &&
       entries[1].name === 'AmneziaWGTunnel$warp' && entries[1].state === 1 &&
       entries[2].name === 'Other' && entries[2].state === null,
      'A: parseServiceEntries reads (name, state) pairs; a block without STATE is null', JSON.stringify(entries));
    ok(parseServiceBinaryPath('SERVICE_NAME: AmneziaWGTunnel$warp\r\n        BINARY_PATH_NAME   : "C:\\Program Files\\Ralysnd Ember\\vendor\\amneziawg.exe"\r\n') ===
       '"C:\\Program Files\\Ralysnd Ember\\vendor\\amneziawg.exe"',
      'A: parseServiceBinaryPath reads the BINARY_PATH_NAME line');
    ok(parseServiceBinaryPath('no such line') === null, 'A: parseServiceBinaryPath is null without the line');
    ok(stripBinaryPathQuotes('"C:\\a\\b.exe" /tunnelservice x') === 'C:\\a\\b.exe',
      'A: stripBinaryPathQuotes takes the quoted exe only');
    ok(stripBinaryPathQuotes('C:\\a\\b.exe') === 'C:\\a\\b.exe', 'A: stripBinaryPathQuotes leaves an unquoted path alone');
  }

  /* ---- B. win-service verbs against the fake SCM ---- */
  {
    const scm = fakeScm({
      FirefoxVPNTun: { state: 1, binaryPath: '"C:\\Program Files\\Ralysnd Ember\\core\\firefox-vpn-tun.exe"' },
      'AmneziaWGTunnel$warp': { state: 4, binaryPath: '"C:\\Program Files\\Ralysnd Ember\\vendor\\amneziawg.exe"' },
      'AmneziaWGTunnel$mine': { state: 1, binaryPath: 'C:\\Program Files\\AmneziaWG\\amneziawg.exe' },
      NeverStartsSvc: { state: 1, binaryPath: '', neverStart: true },
      NeverStopsSvc: { state: 4, binaryPath: '', neverStop: true },
    });
    const svc = fastWinService(scm);
    const q1 = await svc.query('FirefoxVPNTun');
    ok(q1.absent === false && q1.state === 1, 'B: query STOPPED reads state 1');
    const q2 = await svc.query('NoSuchService');
    ok(q2.absent === true && q2.state === null, 'B: query of an absent service is 1060/absent, not an error');
    const st = await svc.startService('FirefoxVPNTun');
    ok(st.started === true && st.state === 4 && scm.calls.some((c) => c === 'start FirefoxVPNTun'),
      'B: startService starts a STOPPED service and polls to RUNNING', JSON.stringify(st));
    const st2 = await svc.startService('FirefoxVPNTun');
    ok(st2.alreadyRunning === true && !scm.calls.slice(scm.calls.indexOf('start FirefoxVPNTun') + 1).includes('start FirefoxVPNTun'),
      'B: startService on a RUNNING service does not start it again');
    const st3 = await svc.startService('NoSuchService');
    ok(st3.absent === true && st3.started === false, 'B: startService on an absent service reports absent');
    const st4 = await svc.startService('NeverStartsSvc');
    ok(st4.started === false && /did not reach RUNNING/.test(st4.error || ''),
      'B: startService on a service that never reaches RUNNING fails by name, never hangs', JSON.stringify(st4));
    const sp = await svc.stopService('AmneziaWGTunnel$warp');
    ok(sp.stopped === true && scm.services.get('AmneziaWGTunnel$warp').state === 1,
      'B: stopService stop-proves a RUNNING service');
    const sp2 = await svc.stopService('NeverStopsSvc');
    ok(sp2.stopped === false && /did not stop/.test(sp2.error || ''),
      'B: stopService on a service that never stops fails by name', JSON.stringify(sp2));
    const tunnels = await svc.listAmneziaWGTunnels();
    ok(tunnels.length === 2 && tunnels.some((t) => t.name === 'AmneziaWGTunnel$warp') &&
       tunnels.some((t) => t.name === 'AmneziaWGTunnel$mine'),
      'B: listAmneziaWGTunnels enumerates every vendor tunnel with its STATE', JSON.stringify(tunnels));
    ok(await svc.isEmberOwnedService('AmneziaWGTunnel$warp', 'C:\\Program Files\\Ralysnd Ember') === true,
      'B: a tunnel whose binary path sits under the install root is Ember-owned');
    ok(await svc.isEmberOwnedService('AmneziaWGTunnel$mine', 'C:\\Program Files\\Ralysnd Ember') === false,
      'B: a tunnel whose binary path sits elsewhere is NOT Ember-owned (foreign — left alone)');
    ok(await svc.isEmberOwnedService('NoSuchService', 'C:\\Program Files\\Ralysnd Ember') === false,
      'B: an absent service is NOT Ember-owned (fail closed)');
    const rm = await svc.removeService('AmneziaWGTunnel$mine');
    ok(rm.removed === true && !scm.services.has('AmneziaWGTunnel$mine'),
      'B: removeService stop-proves + deletes + waits until the SCM agrees it is gone');
  }

  /* ---- C. tun-manager on-demand seam (D-02) ---- */
  {
    // C1: STOPPED service is started BEFORE the bridge spawns.
    const scm = fakeScm({ FirefoxVPNTun: { state: 1, binaryPath: '' } });
    const svc = fastWinService(scm);
    const proc = fakeProc();
    const logs = [];
    const mgr = new TunManager({ proc, log: { log: (l) => logs.push(l) }, emit: () => {},
      adapterBytes: () => ({ up: 0, down: 0, ok: false }), tunService: svc });
    const st = await mgr.start({ name: 'mozilla', socksPort: 10808 });
    ok(st.state === 'starting', 'C1: tun.start with a STOPPED service still starts the session');
    ok(scm.services.get('FirefoxVPNTun').state === 4, 'C1: the service was started on demand before the bridge spawned');
    const startIdx = scm.calls.findIndex((c) => c === 'start FirefoxVPNTun');
    ok(startIdx >= 0 && proc.spawns.length === 1, 'C1: sc start ran and exactly one bridge spawned');
    ok(logs.some((l) => /started on demand/.test(l)), 'C1: the on-demand start is logged');
    // C2: stop() stops the service again (no resident service left behind).
    await mgr.stop();
    ok(scm.services.get('FirefoxVPNTun').state === 1, 'C2: tun.stop stops the service again after the bridge session ends');
    ok(logs.some((l) => /FirefoxVPNTun stopped/.test(l)), 'C2: the service stop is logged');
  }
  {
    // C3: a service that will not start is a NAMED refusal — no bridge spawns.
    const scm = fakeScm({ FirefoxVPNTun: { state: 1, binaryPath: '', neverStart: true } });
    const svc = fastWinService(scm);
    const proc = fakeProc();
    const mgr = new TunManager({ proc, log: { log: () => {} }, emit: () => {},
      adapterBytes: () => ({ up: 0, down: 0, ok: false }), tunService: svc });
    let err = '';
    try { await mgr.start({ name: 'mozilla', socksPort: 10808 }); } catch (e) { err = e.message; }
    ok(/FirefoxVPNTun.*did not start/.test(err), 'C3: tun.start refuses by name when the service will not start', err);
    ok(proc.spawns.length === 0, 'C3: the refused start spawned no bridge (no hello against a stopped service)');
  }
  {
    // C4: an ABSENT service is not a refusal — the bridge installs it.
    const scm = fakeScm({});
    const svc = fastWinService(scm);
    const proc = fakeProc();
    const logs = [];
    const mgr = new TunManager({ proc, log: { log: (l) => logs.push(l) }, emit: () => {},
      adapterBytes: () => ({ up: 0, down: 0, ok: false }), tunService: svc });
    const st = await mgr.start({ name: 'mozilla', socksPort: 10808 });
    ok(st.state === 'starting' && proc.spawns.length === 1, 'C4: tun.start proceeds when the service is absent (the bridge installs it)');
    ok(logs.some((l) => /not installed — the bridge will install it/.test(l)), 'C4: the absent-service path is logged');
  }
  {
    // C5: no seam wired (non-win32) — skip-and-log, session works as before.
    const proc = fakeProc();
    const logs = [];
    const mgr = new TunManager({ proc, log: { log: (l) => logs.push(l) }, emit: () => {},
      adapterBytes: () => ({ up: 0, down: 0, ok: false }) });
    const st = await mgr.start({ name: 'mozilla', socksPort: 10808 });
    ok(st.state === 'starting' && proc.spawns.length === 1, 'C5: tun.start without a seam still starts (skip-and-log)');
    ok(logs.some((l) => /no TUN service seam is wired/.test(l)), 'C5: the missing seam is logged, never faked');
    const st2 = await mgr.stop();
    ok(st2.state === 'idle', 'C5: tun.stop without a seam still stops cleanly');
  }
  {
    // C6: a failing service stop never fails tun.stop (best effort).
    const scm = fakeScm({ FirefoxVPNTun: { state: 4, binaryPath: '', neverStop: true } });
    const svc = fastWinService(scm);
    const proc = fakeProc();
    const logs = [];
    const mgr = new TunManager({ proc, log: { log: (l) => logs.push(l) }, emit: () => {},
      adapterBytes: () => ({ up: 0, down: 0, ok: false }), tunService: svc });
    await mgr.start({ name: 'mozilla', socksPort: 10808 });
    const st = await mgr.stop();
    ok(st.state === 'idle', 'C6: tun.stop succeeds even when the service will not stop');
    ok(logs.some((l) => /did not stop.*converge step 4/.test(l)), 'C6: the failed service stop is logged for converge step 4');
  }
  {
    // C7 (BUILD 2059 Phase 4 scan F4): a bridge-spawn failure
    // stops the on-demand-started service again — no RUNNING
    // service with no session is left behind.
    const scm = fakeScm({ FirefoxVPNTun: { state: 1, binaryPath: '' } });
    const svc = fastWinService(scm);
    const proc = fakeProc();
    proc.start = async () => { throw new Error('spawn failed: ENOENT'); };
    const logs = [];
    const mgr = new TunManager({ proc, log: { log: (l) => logs.push(l) }, emit: () => {},
      adapterBytes: () => ({ up: 0, down: 0, ok: false }), tunService: svc });
    let err = '';
    try { await mgr.start({ name: 'mozilla', socksPort: 10808 }); } catch (e) { err = e.message; }
    ok(/spawn failed/.test(err), 'C7: the bridge-spawn error still propagates to the caller', err);
    ok(scm.services.get('FirefoxVPNTun').state === 1, 'C7: the service was stopped again after the spawn failure (no resident RUNNING service, no session)');
    ok(mgr.state().state === 'idle', 'C7: the manager stays idle after the failed start');
  }

  /* ---- D. converge steps 4 + 5 (D-29) ---- */
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-phase4-converge-'));
    const mkDeps = (scmInit, tunState) => {
      const scm = fakeScm(scmInit);
      const svc = fastWinService(scm);
      return {
        scm, svc,
        deps: buildConvergeDeps({
          log: { log: () => {} },
          corePaths: { root: 'C:\\Program Files\\Ralysnd Ember', keys: () => [] },
          tunManager: { state: () => ({ state: tunState }) },
          winService: svc,
          stateDir: tmp,
        }),
      };
    };
    // D1: RUNNING TUN service + idle TUN manager → observed + cleared.
    {
      const { scm, deps } = mkDeps({ FirefoxVPNTun: { state: 4, binaryPath: '' } }, 'idle');
      const conv = new Converge({ ...deps, stateDir: tmp });
      const summary = await conv.runConverge();
      const tun = summary.steps.find((s) => s.step === 'tun-residue');
      ok(tun && tun.skipped === false && tun.changed === 1, 'D1: step 4 observes + clears a RUNNING TUN service with no live session', JSON.stringify(tun));
      ok(scm.services.get('FirefoxVPNTun').state === 1, 'D1: the stranded service was stopped');
    }
    // D2: RUNNING TUN service + LIVE session → untouched.
    {
      const { scm, deps } = mkDeps({ FirefoxVPNTun: { state: 4, binaryPath: '' } }, 'up');
      const conv = new Converge({ ...deps, stateDir: tmp });
      const summary = await conv.runConverge();
      const tun = summary.steps.find((s) => s.step === 'tun-residue');
      ok(tun && tun.changed === 0 && scm.services.get('FirefoxVPNTun').state === 4,
        'D2: step 4 leaves a RUNNING TUN service alone while a session is live');
    }
    // D3: Ember-owned RUNNING tunnel removed; foreign tunnel untouched.
    {
      const { scm, deps } = mkDeps({
        'AmneziaWGTunnel$warp': { state: 4, binaryPath: '"C:\\Program Files\\Ralysnd Ember\\vendor\\amneziawg.exe"' },
        'AmneziaWGTunnel$mine': { state: 4, binaryPath: 'C:\\Program Files\\AmneziaWG\\amneziawg.exe' },
      }, 'idle');
      const conv = new Converge({ ...deps, stateDir: tmp });
      const summary = await conv.runConverge();
      const eng = summary.steps.find((s) => s.step === 'engine-residue');
      ok(eng && eng.skipped === false && eng.changed === 1, 'D3: step 5 clears exactly the Ember-owned vendor tunnel', JSON.stringify(eng));
      ok(!scm.services.has('AmneziaWGTunnel$warp'), 'D3: the Ember-owned tunnel was removed');
      ok(scm.services.has('AmneziaWGTunnel$mine') && scm.services.get('AmneziaWGTunnel$mine').state === 4,
        'D3: the foreign tunnel was left exactly as found');
    }
    // D4: no seams wired → both steps skip-and-log (never faked).
    {
      const deps = buildConvergeDeps({ log: { log: () => {} }, stateDir: tmp });
      ok(typeof deps.tunResidue !== 'function' && typeof deps.awgResidue !== 'function',
        'D4: without the win-service seam, steps 4/5 stay unwired (skip-and-log)');
      const conv = new Converge({ ...deps, stateDir: tmp });
      const summary = await conv.runConverge();
      ok(summary.steps.find((s) => s.step === 'tun-residue').skipped === true &&
         summary.steps.find((s) => s.step === 'engine-residue').skipped === true,
        'D4: the unwired steps report skipped, never a fake clean');
    }
    // D5: no R-40 step is absent any more.
    ok(CONVERGE_ABSENT_SEAMS.length === 0,
      'D5: CONVERGE_ABSENT_SEAMS is empty — steps 4/5 were wired in Phase 4 (was 2 after the cut)');
    // D6 (BUILD 2059 Phase 4 scan F3): a `sc query` error THROWS
    // — it is never "no stranded service" (silent clean). An
    // absent service still reports clean.
    {
      const errSvc = {
        query: async () => ({ absent: false, state: null, error: 'sc query exited 1' }),
        stopService: async () => ({ stopped: true }),
        listAmneziaWGTunnels: async () => [],
        removeService: async () => ({ removed: true }),
        isEmberOwnedService: async () => false,
      };
      const mkErrDeps = (winService) => buildConvergeDeps({
        log: { log: () => {} },
        corePaths: { root: 'C:\\Program Files\\Ralysnd Ember', keys: () => [] },
        tunManager: { state: () => ({ state: 'idle' }) },
        winService,
        stateDir: tmp,
      });
      let err = '';
      try { await mkErrDeps(errSvc).tunResidue(); } catch (e) { err = e.message; }
      ok(/query failed/.test(err), 'D6: step 4 THROWS on an SCM query error instead of reporting silent clean', err);
      const absentSvc = Object.assign({}, errSvc, { query: async () => ({ absent: true, state: null }) });
      ok(JSON.stringify(await mkErrDeps(absentSvc).tunResidue()) === '[]',
        'D6: step 4 still reports clean for an ABSENT service');
    }
  }

  /* ---- E. Go source locks (D-01 static, D-02 demand-start) ---- */
  {
    const ks = read('core/internal/wfp/killswitch_windows.go');
    // BUILD 2059 Phase 4 scan F9: the old lock matched only the
    // three exact assignment shapes — `flags |=
    // fwpmFilterFlagPersistent` (or any other set-use) sailed
    // through. The lock now rejects ANY use of the three
    // constants outside their const-block declarations (and
    // comments): strip both, then no identifier may remain.
    const ksNoComments = ks.replace(/\/\/[^\n]*/g, '');
    const ksNoDecls = ksNoComments.replace(/^\s*fwpm(?:Provider|Sublayer|Filter)FlagPersistent\s*=\s*0x1\s*$/gm, '');
    ok(!/fwpm(?:Provider|Sublayer|Filter)FlagPersistent/.test(ksNoDecls),
      'E1 (D-01): no FWPM_*_FLAG_PERSISTENT flag is SET anywhere (provider, sublayer, or any filter — any set-use fails)');
    const openFn = ks.slice(ks.indexOf('func openKillSwitchEngine()'));
    ok(/flags:\s*0,/.test(openFn.slice(0, openFn.indexOf('\n}\n'))),
      'E2 (D-01): the kill-switch session stays NON-dynamic (flags 0) — a dynamic session would void arm in the one-shot helper');
    ok(/STATIC/.test(ks) && /D-01/.test(ks),
      'E3 (D-01): the kill-switch source records the static lifetime + the decision');
    const ksGo = read('core/internal/wfp/killswitch.go');
    ok(/STATIC/.test(ksGo) && !/PERSISTENT WFP rules/.test(ksGo),
      'E4 (D-01): the semantics doc no longer calls the rules persistent');
    const tunSvc = read('core/internal/tunservice/service_windows.go');
    ok(/StartType:\s*mgr\.StartManual/.test(tunSvc) && !/StartType:\s*mgr\.StartAutomatic/.test(tunSvc),
      'E5 (D-02): FirefoxVPNTun is StartManual, not StartAutomatic');
    ok(/arman/.test(tunSvc) && /D-02/.test(tunSvc),
      'E6 (D-02): the flip records that arman upstream is StartAutomatic (Q-25) and this is an Ember deviation');
  }

  /* ---- F. installer source locks (orphan sweep + abort path) ---- */
  {
    const iss = read('app/windows/installer/firefox-vpn.iss');
    ok(iss.includes('function SweepAmneziaWGTunnels: Boolean;'),
      'F1: the S2.8 orphan sweep procedure exists');
    const prep = iss.slice(iss.indexOf('function PrepareToInstall'));
    ok(prep.indexOf('SweepAmneziaWGTunnels') > prep.indexOf('OldServiceDeleted := True;') &&
       prep.indexOf('SweepAmneziaWGTunnels') < prep.indexOf('// Step 5:'),
      'F2: PrepareToInstall runs the sweep after step 4 (service deletion) and before step 5 (user-data migration)');
    ok(/start= demand/.test(iss) && !/start= auto/.test(iss),
      'F3: no auto-start service is created anywhere in the installer — the abort path re-registers DEMAND-start');
    const reReg = iss.slice(iss.indexOf('procedure ReRegisterOldService;'));
    ok(/start= demand/.test(reReg.slice(0, reReg.indexOf('\nend;'))),
      'F4: ReRegisterOldService re-creates the old service DEMAND-start');
    ok(iss.includes("RunServiceInstall(ExpandConstant('{app}\\core\\firefox-vpn-tun.exe')"),
      'F5: step 7 still installs FirefoxVPNTun (no regression from the sweep)');
    // BUILD 2059 Phase 4 scan locks (F1/F5/F6): the .iss sweep
    // proves ownership per tunnel, fails LOUD on an unreadable
    // list, and the abort path restarts FirefoxVPNTun.
    const sweep = iss.slice(iss.indexOf('function SweepAmneziaWGTunnels'));
    const sweepBody = sweep.slice(0, sweep.indexOf('\nend;'));
    ok(iss.includes('function IsEmberOwnedTunnel') &&
       iss.includes('function ServiceBinaryPath') &&
       sweepBody.includes('IsEmberOwnedTunnel(Name)'),
      'F6: the sweep proves each tunnel Ember-owned via `sc qc` before touching it (F1 Blocker lock)');
    const ownFn = iss.slice(iss.indexOf('function IsEmberOwnedTunnel'));
    const ownFnBody = ownFn.slice(0, ownFn.indexOf('\nend;'));
    ok(ownFnBody.includes('OldInstallDir') && ownFnBody.includes("ExpandConstant('{app}')"),
      'F7: ownership guards BOTH the old install dir and {app} (an Ember tunnel points at the OLD dir at upgrade time)');
    ok(sweepBody.includes('no tunnel list could be read — aborting Setup') &&
       /Result := False;\s*Exit;/.test(sweepBody),
      'F8: an unreadable tunnel list aborts Setup loudly (F6 — never fails open)');
    const deinit = iss.slice(iss.indexOf('procedure DeinitializeSetup;'));
    ok(deinit.slice(0, deinit.indexOf('\nend;')).includes('RestartTunService'),
      'F9: the OldServiceDeleted abort path restarts FirefoxVPNTun too (F5 High lock)');
    const sweepAbort = iss.slice(iss.indexOf('if not SweepAmneziaWGTunnels then'));
    const sweepAbortStr = sweepAbort.slice(0, sweepAbort.indexOf('Exit;'));
    ok(!sweepAbortStr.includes('Nothing was changed') && sweepAbortStr.includes('already removed'),
      'F10: the sweep abort message no longer claims "Nothing was changed" (F5 — tunnels already removed are gone)');
  }

  /* ---- G. main.js wiring + migration locks ---- */
  {
    const mainSrc = read('electron/main.js');
    ok(mainSrc.includes('migratePcFix2059Settings();') &&
       /loadState\(\); migratePcFix2059Settings\(\); applySettingsSideEffects\(\);/.test(mainSrc),
      'G1: the one-time migration runs at ready, between loadState and applySettingsSideEffects');
    ok(mainSrc.includes("pcFix2059MigrationApplied") &&
       /if \(settings\.startOnBoot\) \{ settings\.startOnBoot = false/.test(mainSrc) &&
       /if \(settings\.autoConnect\) \{ settings\.autoConnect = false/.test(mainSrc),
      'G2: the migration forces persisted startOnBoot + autoConnect false once, gated on its flag');
    ok(/tunService: winService/.test(mainSrc) && /tunManager, winService/.test(mainSrc),
      'G3: the win-service seam reaches the TunManager and the converge wiring');
    ok(/process\.platform === 'win32' \? createWinService/.test(mainSrc),
      'G4: the SCM seam is win32-only — sc.exe is never spawned off Windows');
    const mig = mainSrc.slice(mainSrc.indexOf('function migratePcFix2059Settings()'));
    ok(/try \{\s*saveState\(\);\s*\} catch/.test(mig.slice(0, mig.indexOf('\n}\n'))) &&
       /will retry next launch/.test(mig),
      'G5: the migration state write is guarded — a disk failure retries next launch instead of exiting the app (F8)');
  }

  /* ---- H. quit-settle WG/WARP stop is MOOT after the cut ---- */
  {
    const qs = read('electron/host/quit-settle.js');
    ok(!/wgManager|warpManager/.test(qs),
      'H1: quit-settle holds no reference to any WG/WARP manager (both drivers died in the Phase 1 cut — the brief step 1 is moot; residue is converge step 5 + the uninstall sweep)');
    const uc = read('electron/host/uninstall-cleanup.js');
    ok(uc.includes('removeAWGTunnels'), 'H2: the uninstall AWG sweep (D-18 residue duty) survives for its one upgrade cycle');
  }

  /* ---- I. TierB legs mirror the production host seam (D-02 fix
   * round, run 48486618392) ----
   * Legs (iv) + (xvi) bypass the production host and spawn the
   * REAL bridge through their own TunManager. After T2 the
   * service is RUNNING; converge step 4 (legs (ii)/(iii)
   * launch the packaged host) stops it; the bridge's
   * ensureService only INSTALLS a missing service and never
   * starts a stopped one — so a seam-less leg dies on
   * ErrNoService before UP. The production host wires the REAL
   * win-service seam (main.js) and the legs must do the same;
   * the seam's own behaviour is C1/C2/C7 — this section pins
   * the WIRING, so the seam can never silently drop again. */
  {
    const tunLeg = read('electron/tools/harness2050-tun-leg.cjs');
    ok(tunLeg.includes("require(path.join(hostDir, 'win-service'))") &&
       /new TunManager\(\{[\s\S]*?tunService: createWinService\(\{ log \}\)/.test(tunLeg),
      'I1: leg (iv) wires the REAL win-service seam into its TunManager (createWinService + tunService)');
    /* BUILD 2060: leg (xvi) is RETIRED with the Mozilla
     * tier-(b) legs (harness2054-mozilla-leg.cjs deleted with
     * the tailer). The seam wiring it pinned survives in leg
     * (iv) — I1 above — and the demand-start seam itself is
     * locked by contract-suite T24. This check pins the
     * retirement: the deleted leg is gone, and no tier-(b)
     * script invokes it. */
    ok(!fs.existsSync(path.join(__dirname, 'harness2054-mozilla-leg.cjs')),
      'I2: BUILD 2060 — leg (xvi) is retired (harness2054-mozilla-leg.cjs deleted); its seam wiring lives in leg (iv), pinned by I1 above');
    const tierb = read('electron/tools/harness2050-tierb.ps1');
    ok(!tierb.includes('harness2054-mozilla-leg.cjs') && !tierb.includes('Leg-Mozilla2054'),
      'I2: BUILD 2060 — no tier-(b) script invokes the deleted leg (xvi)');
  }
  {
    // I3: the CI sequence in miniature — service STOPPED (the
    // state converge step 4 leaves after T2), a TunManager
    // built the leg way (real createWinService over the fake
    // SCM) starts it on demand, the bridge's UP line lands,
    // and tun.stop() leaves the service STOPPED again.
    const scm = fakeScm({ FirefoxVPNTun: { state: 1, binaryPath: '' } });
    const svc = fastWinService(scm);
    const proc = fakeProc();
    const mgr = new TunManager({ proc, log: { log: () => {} }, emit: () => {},
      adapterBytes: () => ({ up: 0, down: 0, ok: false }), tunService: svc });
    const st = await mgr.start({ name: 'mozilla', socksPort: 10808 });
    ok(st.state === 'starting' && scm.services.get('FirefoxVPNTun').state === 4,
      'I3: the leg-shaped manager starts a STOPPED service on demand before the bridge spawns');
    proc.line('tun-mozilla', 'stdout', 'UP Firefox index=7');
    ok(mgr.state().state === 'up' && mgr.ifIndex === 7,
      'I3: the UP line lands — the session reaches UP on the demand-started service');
    const idle = await mgr.stop();
    ok(idle.state === 'idle' && scm.services.get('FirefoxVPNTun').state === 1,
      'I3: tun.stop leaves the service STOPPED again (D-02 — no resident RUNNING service, no session)');
  }

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
}

main().catch((e) => { console.error('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
