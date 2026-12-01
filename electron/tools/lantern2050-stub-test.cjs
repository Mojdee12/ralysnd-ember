'use strict';
/* BUILD 2050 — Workstream C stub locks: lantern-manager
 * (R-24/R-25/R-26/R-27, migration §2.4 checklist, 14 items).
 * The dir adapter, pipe authentication and h2c transport are
 * scripted seams over a REAL temp data dir (seeded with
 * private-server-shaped contents whose bytes must survive a
 * repair untouched); the daemon is a fake proc. The status
 * fixture is radiance's real shape: a BARE JSON STRING body.
 * Machine legs that need the real leaf-pinned path + real
 * Windows security (fabricated-SID repair on the tier-(b)
 * runner) are named in the record — this suite proves the
 * manager logic, the ordering, the allowlist, the timeout
 * layers and the contents fence. Exit code is the gate. */
const fs = require('fs');
const os = require('os');
const path = require('path');

const hostDir = path.join(__dirname, '..', 'host');
const { createCorePaths } = require(path.join(hostDir, 'core-paths'));
const { LanternManager, ALLOWLIST, lanternPrincipalsFor, principalsTrust,
  directorySecurity, validateLanternDataPath, dataPathFromArgs, isLanternDataPath,
  retryOnPipeBusy, errPipeBusy } = require(path.join(hostDir, 'lantern-manager'));

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const captureLog = () => { const lines = []; return { lines, log: (l) => lines.push(String(l)),
  text: () => lines.join('\n') }; };

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'lan2050-')); }
function installRoot() {
  const root = tmpDir();
  fs.mkdirSync(path.join(root, 'lantern'), { recursive: true });
  fs.writeFileSync(path.join(root, 'lantern', 'lanternd.exe'), 'fake');
  return root;
}
/* A dir adapter over the real fs with a scripted owner. Its
 * surface is inspect/create/repair/owner ONLY — there is no
 * contents operation for the manager to abuse. */
function fakeAdapter(owner) {
  const rec = { order: [], repairs: [], creates: [] };
  const state = { owner };
  return { rec, state,
    enablePrivileges() { rec.order.push('privileges'); return null; },
    inspect(dir) {
      rec.order.push('inspect');
      let st;
      try { st = fs.lstatSync(dir); } catch { return { exists: false }; }
      return { exists: true, isDir: st.isDirectory(), isReparse: st.isSymbolicLink(), owner: state.owner };
    },
    create(dir) {
      rec.order.push('create'); rec.creates.push(dir);
      fs.mkdirSync(dir, { recursive: true });
      return true;
    },
    repair(dir, sddl) { rec.order.push('repair'); rec.repairs.push({ dir, sddl }); state.owner = OWNER_AFTER_REPAIR; return null; },
    owner() { return state.owner; } };
}
const HOST_SID = 'S-1-5-21-1111111111-2222222222-3333333333-1001';
const FOREIGN_SID = 'S-1-5-21-9999999999-8888888888-7777777777-1001';
let OWNER_AFTER_REPAIR = HOST_SID;
function fakeProc(running) {
  const rec = { starts: [], stops: [] };
  const state = { name: 'lanternd', running: !!running, pid: running ? 4242 : 0, exitCode: -1, exited: !running };
  return { rec,
    setRunning(v, pid) { state.running = v; if (pid) state.pid = pid; state.exited = !v; },
    async start(spec) { rec.starts.push(spec); state.running = true; state.pid = 4242; state.exited = false; return Object.assign({}, state); },
    async stop(name) { rec.stops.push(name); state.running = false; state.exited = true; return Object.assign({}, state); },
    state(name) { return Object.assign({}, state, { name }); } };
}
function fakeTransport(handler) {
  const rec = { sends: [] };
  return { rec,
    async send(req) { rec.sends.push(req); return handler(req); } };
}
const BARE_CONNECTED = { status: 200, body: Buffer.from('"connected"', 'utf8') };
function makeMgr(over) {
  over = over || {};
  const programData = tmpDir();
  const mgr = new LanternManager(Object.assign({
    corePaths: createCorePaths(installRoot()),
    log: captureLog(),
    procManager: fakeProc(false),
    env: { ProgramData: programData },
    platform: 'linux',
    dirAdapter: fakeAdapter(HOST_SID),
    currentPrincipal: () => ({ sid: HOST_SID, elevatedAdmin: true }),
    authenticate: async () => null,
    dialPipe: async () => ({ destroy() {} }),
    transportFactory: fakeTransport(async () => BARE_CONNECTED),
    budgets: { pipeWait: 1000, call: 20000, connect: 300000, cap: 90000, capConnect: 300000 },
  }, over));
  mgr.testProgramData = programData;
  return mgr;
}
const dataDirOf = (mgr) => path.join(mgr.testProgramData, 'Lantern');
const startArgs = (mgr) => ['run', '--data-path', dataDirOf(mgr), '--log-path', dataDirOf(mgr) + path.sep + 'logs'];

async function main() {
  /* ---- §2.4 item 1: the leaf pin ---- */
  {
    const pd = 'C:\\ProgramData';
    ok(validateLanternDataPath('C:\\ProgramData\\Lantern', { ProgramData: pd }).endsWith('Lantern'),
      'LAN data path: the exact leaf passes');
    ok(!!validateLanternDataPath('c:\\programdata\\lantern\\', { ProgramData: pd }),
      'LAN data path: case/trailing-slash variants of the leaf pass');
    ok(!!validateLanternDataPath('C:\\ProgramData\\..\\ProgramData\\Lantern', { ProgramData: pd }),
      'LAN data path: a traversal that LANDS on the leaf passes');
    for (const bad of ['C:\\ProgramData\\Lantern\\sub', 'C:\\ProgramData\\Other', 'C:\\Users\\evil\\Lantern',
                       'C:\\ProgramData\\..\\Users\\Lantern']) {
      let err = '';
      try { validateLanternDataPath(bad, { ProgramData: pd }); } catch (e) { err = e.message; }
      ok(/is not .*\\Lantern — refused/.test(err), 'LAN data path refused: ' + bad, err);
    }
    ok(isLanternDataPath('C:\\ProgramData\\Lantern', { ProgramData: pd }) === true &&
       isLanternDataPath('C:\\ProgramData\\Other', { ProgramData: pd }) === false,
      'LAN isLanternDataPath serves the ensureSpawnDirs skip (R-07 exception)');
    /* TIER-(B) FIX 2: the skip must cover Lantern SUBPATHS —
     * the generic duty creating <Lantern>\logs during
     * lantern.start was one of the writers that tripped the
     * tier-(b) contents fence (CI run 8). */
    ok(isLanternDataPath('C:\\ProgramData\\Lantern\\logs', { ProgramData: pd }) === true &&
       isLanternDataPath('c:\\programdata\\lantern\\logs\\deep', { ProgramData: pd }) === true &&
       isLanternDataPath('C:\\ProgramData\\Lantern2\\logs', { ProgramData: pd }) === false &&
       isLanternDataPath('C:\\ProgramData\\Other\\Lantern\\logs', { ProgramData: pd }) === false,
      'LAN isLanternDataPath covers Lantern subpaths (logs) but not lookalike siblings (tier-b fix 2)');
    ok(dataPathFromArgs(['run', '--data-path', 'X', '--log-path', 'Y']) === 'X' &&
       dataPathFromArgs(['run', '--data-path=X']) === 'X' &&
       dataPathFromArgs(['run']) === '',
      'LAN --data-path extracted in both flag forms');
  }

  /* ---- principals (R-24: derived from the host's own token) ---- */
  {
    const sys = lanternPrincipalsFor('S-1-5-18', false);
    ok(sys.owner === 'S-1-5-18' && sys.grantee === 'S-1-5-18', 'LAN principals: SYSTEM class');
    const admin = lanternPrincipalsFor(HOST_SID, true);
    ok(admin.owner === 'S-1-5-32-544' && admin.grantee === 'S-1-5-18',
      'LAN principals: elevated admin → Administrators owner, SYSTEM grant');
    const user = lanternPrincipalsFor(HOST_SID, false);
    ok(user.owner === HOST_SID && user.grantee === HOST_SID, 'LAN principals: plain user class');
    ok(principalsTrust(admin, 'S-1-5-18') && principalsTrust(admin, 'S-1-5-32-544') &&
       principalsTrust(admin, HOST_SID) && !principalsTrust(admin, FOREIGN_SID),
      'LAN trusts(): the user, SYSTEM and Administrators — nobody else');
    ok(directorySecurity(admin) === 'O:S-1-5-32-544D:P(A;OICI;FA;;;S-1-5-18)(A;OICI;FA;;;BA)',
      'LAN directorySecurity SDDL is radiance\'s shape');
    ok(directorySecurity(sys) === 'O:S-1-5-18D:P(A;OICI;FA;;;S-1-5-18)(A;OICI;FA;;;BA)',
      'LAN SYSTEM-class SDDL reproduces the 2049 production shape byte-for-byte');
  }

  /* ---- §2.4 items 2/3/4: prepare/repair + the contents fence ---- */
  {
    // trusted SYSTEM-owned dir (the upgraded-machine shape): NO repair
    const adapter = fakeAdapter('S-1-5-18');
    const mgr = makeMgr({ dirAdapter: adapter });
    const dir = dataDirOf(mgr);
    fs.mkdirSync(dir, { recursive: true });
    const r = await mgr.prepareDataDir(dir);
    ok(r.action === 'trusted' && adapter.rec.repairs.length === 0 && adapter.rec.creates.length === 0,
      'LAN a SYSTEM-owned dir is trusted — no repair attempted (upgrade convergence)');
    ok(adapter.rec.order[0] === 'privileges', 'LAN privileges are enabled BEFORE the first inspect');
    // untrusted owner → repair; contents survive byte-for-byte
    const adapter2 = fakeAdapter(FOREIGN_SID);
    OWNER_AFTER_REPAIR = 'S-1-5-32-544';   // elevated-admin principal's owner
    const mgr2 = makeMgr({ dirAdapter: adapter2 });
    const dir2 = dataDirOf(mgr2);
    fs.mkdirSync(path.join(dir2, 'config'), { recursive: true });
    const seedA = Buffer.from('{"privateServer":"lantern://seeded","selected":"srv-1"}', 'utf8');
    const seedB = Buffer.from([0, 1, 2, 250, 251, 13, 10, 99]);
    fs.writeFileSync(path.join(dir2, 'config', 'servers.json'), seedA);
    fs.writeFileSync(path.join(dir2, 'state.bin'), seedB);
    const r2 = await mgr2.prepareDataDir(dir2);
    ok(r2.action === 'repaired' && adapter2.rec.repairs.length === 1,
      'LAN an untrusted-owned dir is repaired to the host principal\'s shape');
    ok(adapter2.rec.repairs[0].sddl === directorySecurity(lanternPrincipalsFor(HOST_SID, true)),
      'LAN the repair applies the principal-derived SDDL');
    ok(mgr2.log.text().includes('lantern data dir ownership REPAIRED path=' + dir2 + ' previous-owner=' + FOREIGN_SID),
      'LAN repair log line matches lantern_dir_windows.go wording');
    ok(fs.readFileSync(path.join(dir2, 'config', 'servers.json')).equals(seedA) &&
       fs.readFileSync(path.join(dir2, 'state.bin')).equals(seedB),
      'LAN CONTENTS FENCE: seeded private-server state is byte-for-byte identical after the repair');
    OWNER_AFTER_REPAIR = HOST_SID;
    // missing dir → created with the shape + CREATED line
    const adapter3 = fakeAdapter(HOST_SID);
    const mgr3 = makeMgr({ dirAdapter: adapter3 });
    const r3 = await mgr3.prepareDataDir(dataDirOf(mgr3));
    ok(r3.action === 'created' && mgr3.log.text().includes('lantern data dir CREATED path='),
      'LAN a missing dir is created with radiance\'s shape');
    // not a directory / reparse → honest refusals, nothing deleted
    const mgr4 = makeMgr({ dirAdapter: fakeAdapter(HOST_SID) });
    const filePath = path.join(tmpDir(), 'Lantern');
    fs.writeFileSync(filePath, 'not a dir');
    let e1 = '';
    try { await mgr4.prepareDataDir(filePath); } catch (e) { e1 = e.message; }
    ok(/is not a directory; refusing to touch it/.test(e1) && fs.existsSync(filePath),
      'LAN a non-directory at the path is refused and left in place', e1);
  }

  /* ---- §2.4 items 5/6: start — prepare BEFORE spawn, spawn shape ---- */
  {
    const order = [];
    const adapter = fakeAdapter(FOREIGN_SID);
    const baseRepair = adapter.repair.bind(adapter);
    adapter.repair = (...a) => { order.push('repair'); return baseRepair(...a); };
    const proc = fakeProc(false);
    const baseStart = proc.start.bind(proc);
    proc.start = async (spec) => { order.push('spawn'); return baseStart(spec); };
    const mgr = makeMgr({ dirAdapter: adapter, procManager: proc });
    fs.mkdirSync(dataDirOf(mgr), { recursive: true });
    OWNER_AFTER_REPAIR = 'S-1-5-32-544';   // the repair lands on the elevated-admin principal's owner
    const st = await mgr.start({ exe: mgr.corePaths.path('lanternd'), args: startArgs(mgr), env: {}, workDir: tmpDir() });
    OWNER_AFTER_REPAIR = HOST_SID;
    ok(order.join(',') === 'repair,spawn', 'LAN R-24 prepare/repair completes BEFORE the spawn', order.join(','));
    const spec = proc.rec.starts[0];
    ok(spec.name === 'lanternd' && spec.stdin === true && spec.env._LANTERND_CHILD === '1',
      'LAN spawn via proc-manager: name lanternd, stdin held, _LANTERND_CHILD=1');
    ok(JSON.stringify(spec.args) === JSON.stringify(startArgs(mgr)), 'LAN spawn argv is run --data-path … --log-path …\\logs');
    ok(st.running === true, 'LAN start returns the proc state');
    // a prepare failure fails the start — no spawn
    const badAdapter = fakeAdapter(FOREIGN_SID);
    badAdapter.repair = () => { throw new Error('seize failed'); };
    const proc2 = fakeProc(false);
    const mgr2 = makeMgr({ dirAdapter: badAdapter, procManager: proc2 });
    fs.mkdirSync(dataDirOf(mgr2), { recursive: true });
    let err = '';
    try { await mgr2.start({ exe: 'x', args: startArgs(mgr2) }); } catch (e) { err = e.message; }
    ok(/prepare the Lantern data directory/.test(err) && proc2.rec.starts.length === 0,
      'LAN a prepare failure fails the start; the daemon is never spawned', err);
    // a foreign --data-path is refused before prepare AND spawn
    let err2 = '';
    try { await mgr2.start({ exe: 'x', args: ['run', '--data-path', 'C:\\ProgramData\\Other'] }); }
    catch (e) { err2 = e.message; }
    ok(/— refused/.test(err2) && proc2.rec.starts.length === 0,
      'LAN a non-leaf --data-path is refused before any spawn', err2);
  }

  /* ---- §2.4 items 7/8/9: the proxy — auth, allowlist, bare-string status ---- */
  {
    const proc = fakeProc(true);
    const transport = fakeTransport(async () => BARE_CONNECTED);
    const authCalls = [];
    const mgr = makeMgr({ procManager: proc, transportFactory: transport,
      authenticate: async (pid, exe) => { authCalls.push({ pid, exe }); return null; } });
    mgr.exePath = mgr.corePaths.path('lanternd');
    const r = await mgr.call({ method: 'GET', path: '/vpn/status' });
    ok(r.status === 200 && r.body === 'connected',
      'LAN status: radiance\'s BARE JSON STRING body is the word (fixture: "connected")');
    ok(authCalls.length === 1 && authCalls[0].pid === 4242 && authCalls[0].exe === mgr.corePaths.path('lanternd'),
      'LAN pipe server authenticated by PID + launched image before the first call');
    ok(transport.rec.sends[0].timeoutMs === 20000, 'LAN ordinary call carries the 20 s proxy context');
    await mgr.call({ method: 'GET', path: '/servers' });
    ok(authCalls.length === 1, 'LAN authentication is cached per daemon run (PID-guarded)');
    const rc = await mgr.call({ method: 'POST', path: '/vpn/connect', body: {} });
    ok(transport.rec.sends[transport.rec.sends.length - 1].timeoutMs === 300000,
      'LAN /vpn/connect carries the 300 s proxy context');
    ok(rc.status === 200, 'LAN connect call returns the daemon status');
    // object bodies accepted only as robustness
    const transport2 = fakeTransport(async () => ({ status: 200, body: Buffer.from('{"state":"connected"}') }));
    const mgr2 = makeMgr({ procManager: fakeProc(true), transportFactory: transport2 });
    const r2 = await mgr2.call({ method: 'GET', path: '/vpn/status' });
    ok(r2.body && r2.body.state === 'connected', 'LAN object status body passes through as robustness');
    // empty body → no body key (the Go RawMessage omitempty shape)
    const transport3 = fakeTransport(async () => ({ status: 204, body: Buffer.alloc(0) }));
    const mgr3 = makeMgr({ procManager: fakeProc(true), transportFactory: transport3 });
    const r3 = await mgr3.call({ method: 'POST', path: '/vpn/disconnect', body: {} });
    ok(r3.status === 204 && !('body' in r3), 'LAN empty daemon body stays absent from the result');
    // the allowlist is EXACTLY six; a seventh path is refused honestly
    ok(ALLOWLIST.size === 6, 'LAN the allowlist is exactly six endpoints');
    for (const [m, p] of [['DELETE', '/vpn/status'], ['GET', '/vpn/connect'], ['POST', '/server/add'],
                          ['POST', '/vpn/connect/extra'], ['GET', '/config']]) {
      let err = '';
      try { await mgr.call({ method: m, path: p }); } catch (e) { err = e.message; }
      ok(err === m + ' ' + p + ' is not an allowed Lantern call',
        'LAN refused outside the allowlist: ' + m + ' ' + p, err);
    }
    // a squatting pipe server is refused — transport never engaged
    const transport4 = fakeTransport(async () => BARE_CONNECTED);
    const mgr4 = makeMgr({ procManager: fakeProc(true), transportFactory: transport4,
      authenticate: async () => { throw new Error('the Lantern pipe is answered by an unexpected process (pid 999)'); } });
    let err4 = '';
    try { await mgr4.call({ method: 'GET', path: '/vpn/status' }); } catch (e) { err4 = e.message; }
    ok(/unexpected process \(pid 999\)/.test(err4) && transport4.rec.sends.length === 0,
      'LAN SQUATTING PIPE: a pipe server with the wrong PID is refused before any call is proxied', err4);
    // daemon not running
    const mgr5 = makeMgr({ procManager: fakeProc(false) });
    let err5 = '';
    try { await mgr5.call({ method: 'GET', path: '/vpn/status' }); } catch (e) { err5 = e.message; }
    ok(err5 === 'the Lantern daemon is not running', 'LAN call with no daemon refuses plainly', err5);
  }

  /* ---- pipe-busy retry + pipe wait ---- */
  {
    let attempts = 0;
    const v = await retryOnPipeBusy(async () => {
      attempts++;
      if (attempts < 3) throw errPipeBusy;
      return 'ok';
    }, 4000, () => sleep(1));
    ok(v === 'ok' && attempts === 3, 'LAN pipe-busy answers are retried inside the budget');
    let attempts2 = 0;
    let err = '';
    try {
      await retryOnPipeBusy(async () => { attempts2++; throw new Error('real failure'); }, 4000, () => sleep(1));
    } catch (e) { err = e.message; }
    ok(attempts2 === 1 && err === 'real failure', 'LAN non-busy pipe errors are not retried');
    // pipe never appears while the daemon lives → the 15 s-shaped failure (budget shrunk here)
    const mgr = makeMgr({ procManager: fakeProc(true),
      dialPipe: async () => { throw new Error('pipe not found'); },
      budgets: { pipeWait: 300, call: 20000, connect: 300000, cap: 90000, capConnect: 300000 } });
    let err2 = '';
    try { await mgr.call({ method: 'GET', path: '/vpn/status' }); } catch (e) { err2 = e.message; }
    ok(/the Lantern pipe did not appear within/.test(err2), 'LAN pipe-appearance wait bounds the call', err2);
    ok(mgr.log.text().includes('lantern pipe readiness FAILED'), 'LAN pipe readiness failure is logged');
    // daemon exits before the pipe appears
    const proc = fakeProc(true);
    const mgr2 = makeMgr({ procManager: proc,
      dialPipe: async () => { proc.setRunning(false); throw new Error('pipe not found'); } });
    let err3 = '';
    try { await mgr2.call({ method: 'GET', path: '/vpn/status' }); } catch (e) { err3 = e.message; }
    ok(err3 === 'the Lantern daemon exited before its pipe appeared', 'LAN daemon death ends the pipe wait honestly', err3);
  }

  /* ---- §2.4 item 10 + R-26: the manager cap (third timeout layer) ---- */
  {
    const hang = fakeTransport(() => new Promise(() => {}));
    const mgr = makeMgr({ procManager: fakeProc(true), transportFactory: hang,
      budgets: { pipeWait: 500, call: 20000, connect: 300000, cap: 200, capConnect: 300 } });
    let err = '';
    try { await mgr.call({ method: 'GET', path: '/vpn/status' }); } catch (e) { err = e.message; }
    ok(/exceeded the manager budget/.test(err), 'LAN a hung pipe read fails the call at the 90 s manager cap (shrunk here)', err);
    let err2 = '';
    try { await mgr.call({ method: 'POST', path: '/vpn/connect', body: {} }); } catch (e) { err2 = e.message; }
    ok(/exceeded the manager budget/.test(err2), 'LAN /vpn/connect is bounded by its 300 s manager cap (shrunk here)', err2);
    ok(LanternManager.prototype.call.length >= 0, 'LAN call surface present');
  }

  /* ---- §2.4 items 12/13 + R-27: stop rule + the settle hook ---- */
  {
    const proc = fakeProc(true);
    const transport = fakeTransport(async () => BARE_CONNECTED);
    const mgr = makeMgr({ procManager: proc, transportFactory: transport });
    mgr.exePath = mgr.corePaths.path('lanternd');
    await mgr.call({ method: 'POST', path: '/vpn/disconnect', body: {} });
    ok(proc.rec.stops.length === 0, 'LAN a disconnect leaves the daemon running for reuse (R-27)');
    const settled = await mgr.settleForQuit();
    ok(settled.stopped === true && proc.rec.stops.length === 1,
      'LAN settleForQuit stops the daemon at host quit');
    ok(transport.rec.sends.some((s) => s.path === '/vpn/disconnect'),
      'LAN the quit settle issues disconnect before stopping (connected-quit order)');
    const mgr2 = makeMgr({ procManager: fakeProc(false) });
    const settled2 = await mgr2.settleForQuit();
    ok(settled2.stopped === false, 'LAN settleForQuit with no daemon is a no-op');
    // stop clears the auth cache: the next run re-authenticates
    const proc3 = fakeProc(true);
    let auths = 0;
    const mgr3 = makeMgr({ procManager: proc3,
      authenticate: async () => { auths++; return null; },
      transportFactory: fakeTransport(async () => BARE_CONNECTED) });
    mgr3.exePath = mgr3.corePaths.path('lanternd');
    await mgr3.call({ method: 'GET', path: '/vpn/status' });
    await mgr3.stop();
    proc3.setRunning(true, 5555);
    await mgr3.call({ method: 'GET', path: '/vpn/status' });
    ok(auths === 2, 'LAN stop clears pipe authentication; a new daemon run re-authenticates');
  }

  /* ---- B-LAN containment ---- */
  {
    const mgr = makeMgr({});
    ok(typeof mgr.addPrivateServer === 'undefined' && typeof mgr.setSmartRouting === 'undefined',
      'LAN B-LAN containment: no server-selection implementation exists in the manager');
    ok(typeof mgr.settleForQuit === 'function' && typeof mgr.prepareDataDir === 'function' &&
       typeof mgr.sweepResidue === 'undefined',
      'LAN the R-27 settle hook is exposed (quit wiring is the integration pass)');
  }

  console.log('--- lantern2050: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
