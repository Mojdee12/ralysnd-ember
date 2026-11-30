'use strict';
/* BUILD 2050 — Workstream C stub locks: wg-manager (R-20/R-21,
 * migration §2.6 checklist, 10 items). The SCM is a scripted
 * runner over REAL `sc.exe query` output fixtures; the conf
 * store is a real temp directory (DACL via the posix-mode
 * protector on this host, plus a recording protector for the
 * verify-after-write discipline). Exit code is the gate. */
const fs = require('fs');
const os = require('os');
const path = require('path');

const hostDir = path.join(__dirname, '..', 'host');
const { createCorePaths } = require(path.join(hostDir, 'core-paths'));
const { WgManager, awgTunnelNameFor, wgServiceName, parseSCQueryState,
  START_BUDGET_MS } = require(path.join(hostDir, 'wg-manager'));
const { fileProtectionProof, fixtureCases } = require(path.join(__dirname, 'protection-proof.cjs'));

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};

/* Real `sc.exe query` output shapes. */
const scOut = (word, num) => '\r\nSERVICE_NAME: AmneziaWGTunnel$ember \r\n' +
  '        TYPE               : 10  WIN32_OWN_PROCESS  \r\n' +
  '        STATE              : ' + num + '  ' + word + ' \r\n' +
  '                                (STOPPABLE, NOT_PAUSABLE, IGNORES_SHUTDOWN)\r\n' +
  '        WIN32_EXIT_CODE    : 0  (0x0)\r\n        SERVICE_EXIT_CODE  : 0  (0x0)\r\n' +
  '        CHECKPOINT         : 0x0\r\n        WAIT_HINT          : 0x0\r\n';
const SC_RUNNING = scOut('RUNNING', 4);
const SC_STOPPED = scOut('STOPPED', 1);
const SC_START_PENDING = scOut('START_PENDING', 2);
const SC_ABSENT = '[SC] EnumQueryServicesStatus:OpenService FAILED 1060:\r\n\r\n' +
  'The specified service does not exist as an installed service.\r\n';

/* A scripted SCM: svcName → word ('running'|'stopped'|'absent'). */
function fakeSCM() {
  const services = new Map();
  const calls = [];
  const runner = async (name, args) => {
    calls.push({ name, args: args.slice() });
    if (name === 'sc.exe') {
      const [verb, svc] = args;
      const cur = services.get(svc) || 'absent';
      if (verb === 'query') {
        if (cur === 'absent') return { out: SC_ABSENT, err: new Error('exit 1060') };
        if (cur === 'running') return { out: SC_RUNNING, err: null };
        if (cur === 'start_pending') return { out: SC_START_PENDING, err: null };
        return { out: SC_STOPPED, err: null };
      }
      if (verb === 'start') {
        if (cur === 'absent') return { out: '[SC] StartService FAILED 1060', err: new Error('no service') };
        services.set(svc, 'running');
        return { out: '', err: null };
      }
      if (verb === 'stop') { services.set(svc, 'stopped'); return { out: '', err: null }; }
      if (verb === 'delete') { services.delete(svc); return { out: '[SC] DeleteService SUCCESS', err: null }; }
    }
    if (args[0] === '/installtunnelservice') {
      const conf = args[1];
      const tunnel = path.basename(conf, '.conf');
      services.set(wgServiceName(tunnel), 'running');
      return { out: '', err: null };
    }
    if (args[0] === '/uninstalltunnelservice') {
      services.delete(wgServiceName(args[1]));
      return { out: '', err: null };
    }
    return { out: '', err: new Error('unscripted command ' + name + ' ' + args.join(' ')) };
  };
  return { services, calls, runner };
}

function tmpRoot() { return fs.mkdtempSync(path.join(os.tmpdir(), 'wg2050-')); }
function installRoot(withExe) {
  const root = tmpRoot();
  fs.mkdirSync(path.join(root, 'wireguard'), { recursive: true });
  if (withExe !== false) fs.writeFileSync(path.join(root, 'wireguard', 'amneziawg.exe'), 'fake');
  return root;
}
function recordingProtector(verifyResult) {
  const rec = { secured: [], verified: [] };
  return { rec,
    secureDir(p) { rec.secured.push(p); return null; },
    secureFile(p) { rec.secured.push(p); return null; },
    /* CI fix 2: the double is FAITHFUL — verifyProtected only
     * reports protected for a path secure* was actually applied
     * to (unless a verifyResult override scripts the failure
     * case), so the win32-branch proof below can genuinely fail
     * if the manager stops securing the store. */
    verifyProtected(p) { rec.verified.push(p); return verifyResult || { known: true, protected: rec.secured.includes(p) }; } };
}
const CONF = '[Interface]\nPrivateKey = abc\nAddress = 10.0.0.2/32\n\n[Peer]\nPublicKey = def\nEndpoint = 1.2.3.4:51820\nAllowedIPs = 0.0.0.0/0\n';

async function main() {
  /* ---- §2.6 item 1: the name fold corpus ---- */
  const corpus = [
    ['My VPN', 'My_VPN'],
    ['  spaced  name ', 'spaced__name'],
    ['سرور ایران', 'ember'],
    ['a'.repeat(50), 'a'.repeat(40)],
    ['..__name__..', 'name'],
    ['a.b_c-d=e+f', 'a.b_c-d=e+f'],
    ['', 'ember'],
    ['!!!', 'ember'],
    ['._', 'ember'],
    ['profile #1 (home)', 'profile__1__home'],
    ['x'.repeat(39) + ' ü', 'x'.repeat(39)],
    ['München Server', 'M_nchen_Server'],
  ];
  for (const [input, want] of corpus) {
    ok(awgTunnelNameFor(input) === want, 'WG fold ' + JSON.stringify(input) + ' → ' + JSON.stringify(want),
      'got ' + JSON.stringify(awgTunnelNameFor(input)));
  }
  ok(wgServiceName('ember') === 'AmneziaWGTunnel$ember', 'WG service name is AmneziaWGTunnel$<name>');

  /* ---- state parsing from real fixtures ---- */
  ok(parseSCQueryState(SC_RUNNING).state === 'running', 'WG parse RUNNING fixture');
  ok(parseSCQueryState(SC_STOPPED).state === 'stopped', 'WG parse STOPPED fixture');
  ok(parseSCQueryState(SC_START_PENDING).state === 'start_pending', 'WG parse START_PENDING fixture');
  const absent = parseSCQueryState(SC_ABSENT);
  ok(absent.ok === false, 'WG parse 1060 fixture carries no STATE line');

  ok(START_BUDGET_MS === 75000, 'WG the 75 s slowness budget is the manager internal budget');

  /* CI fix 2: the protection-proof helper's BOTH branches are
   * executed against synthetic fixtures on every host, so the
   * win32 branch is proven by construction on Linux too. */
  for (const [name, got, want] of fixtureCases()) {
    ok(got === want, 'WG protection-proof fixture: ' + name, 'got ' + got);
  }

  /* ---- §2.6 item 2: conf validation before any write/SCM ---- */
  {
    const scm = fakeSCM();
    const store = path.join(tmpRoot(), 'wireguard');
    const mgr = new WgManager({ corePaths: createCorePaths(installRoot()), runner: scm.runner,
      storeDir: store, protector: recordingProtector(), pollDelayMs: 0 });
    let threw = '';
    try { await mgr.start({ name: 'bad', confText: '[Interface]\nPrivateKey = x\n' }); }
    catch (e) { threw = e.message; }
    ok(/\[Interface\]\/\[Peer\]/.test(threw), 'WG conf without [Peer] refused', threw);
    ok(scm.calls.length === 0, 'WG refused conf made zero SCM calls');
    ok(!fs.existsSync(store), 'WG refused conf wrote nothing to the store');
  }

  /* ---- happy path: absent → install → RUNNING ---- */
  {
    const scm = fakeSCM();
    const root = installRoot();
    const store = path.join(tmpRoot(), 'wireguard');
    const prot = recordingProtector();
    const mgr = new WgManager({ corePaths: createCorePaths(root), runner: scm.runner,
      storeDir: store, protector: prot, pollDelayMs: 0 });
    const st = await mgr.start({ name: 'Home VPN', confText: CONF, exe: '/evil/amneziawg.exe' });
    ok(st.running === true && st.state === 'running', 'WG start reaches RUNNING via install');
    ok(st.tunnelName === 'Home_VPN' && st.serviceName === 'AmneziaWGTunnel$Home_VPN', 'WG start state carries folded names');
    const install = scm.calls.find((c) => c.args[0] === '/installtunnelservice');
    ok(!!install, 'WG absent tunnel installed via /installtunnelservice');
    /* §2.6 item 5: the exe is the core-paths one; the param is ignored. */
    ok(install && install.name === path.join(root, 'wireguard', 'amneziawg.exe'),
      'WG install ran the install-root exe, not the param-supplied path', install && install.name);
    ok(!scm.calls.some((c) => c.name.includes('/evil/')), 'WG param-supplied exe never executed');
    /* §2.6 item 4: protected store write. */
    const confPath = path.join(store, 'Home_VPN.conf');
    ok(fs.existsSync(confPath) && fs.readFileSync(confPath, 'utf8') === CONF, 'WG conf stored at the ProgramData-shaped path');
    /* CI fix 2: platform-honest protection proof — POSIX proves
     * mode 0600; win32 (where Node reports ~0666 regardless)
     * proves the conf lives inside the store dir whose
     * protected DACL this suite's protector verifies. Both
     * branches can fail; neither is a skip. */
    ok(fileProtectionProof({ platform: process.platform, mode: fs.statSync(confPath).mode,
      verify: () => prot.verifyProtected(store, 'dir'), filePath: confPath, containerDir: store }),
      'WG conf protection proven (mode 0600 on POSIX; verified protected store-dir DACL + containment on Windows)');
    ok(prot.rec.secured.includes(store), 'WG store dir DACL applied on write');
    ok(prot.rec.verified.includes(store), 'WG store dir DACL verified after the write');

    /* §2.6 item 3: running-tunnel rule. */
    const callsBefore = scm.calls.length;
    const again = await mgr.start({ name: 'Home VPN', confText: CONF });
    ok(again.running === true, 'WG identical conf on a running tunnel is idempotent success');
    ok(!scm.calls.slice(callsBefore).some((c) => c.args[0] === '/installtunnelservice' || c.args[0] === 'start'),
      'WG idempotent start issued no install/start');
    let refused = '';
    try { await mgr.start({ name: 'Home VPN', confText: CONF.replace('10.0.0.2', '10.0.0.9') }); }
    catch (e) { refused = e.message; }
    ok(/running — stop it before changing its config/.test(refused), 'WG different conf on a running tunnel refused', refused);
    ok(fs.readFileSync(confPath, 'utf8') === CONF, 'WG stored conf byte-unchanged after the refusal');

    /* §2.6 item 6: stop via /uninstalltunnelservice. */
    const after = await mgr.stop({ name: 'Home VPN', exe: '/evil/amneziawg.exe' });
    const un = scm.calls.find((c) => c.args[0] === '/uninstalltunnelservice');
    ok(!!un && un.args[1] === 'Home_VPN', 'WG stop uninstalls by tunnel NAME');
    ok(un && un.name === path.join(root, 'wireguard', 'amneziawg.exe'), 'WG stop exe also ignores the param path');
    ok(after.state === 'absent', 'WG stop ends with the service absent');
    ok(!fs.existsSync(confPath), 'WG stop deletes the stored conf');
  }

  /* ---- existing stopped service → sc start; failing sc start → install ---- */
  {
    const scm = fakeSCM();
    scm.services.set('AmneziaWGTunnel$ember', 'stopped');
    const mgr = new WgManager({ corePaths: createCorePaths(installRoot()), runner: scm.runner,
      storeDir: path.join(tmpRoot(), 'wireguard'), protector: recordingProtector(), pollDelayMs: 0 });
    const st = await mgr.start({ name: 'ember', confText: CONF });
    ok(st.running === true, 'WG stopped tunnel started via sc start');
    ok(scm.calls.some((c) => c.name === 'sc.exe' && c.args[0] === 'start'), 'WG sc start was used');
    ok(!scm.calls.some((c) => c.args[0] === '/installtunnelservice'), 'WG no install when sc start works');
  }

  /* ---- §2.6 item 6b: SCM fallback when the tool cannot be resolved ---- */
  {
    const scm = fakeSCM();
    scm.services.set('AmneziaWGTunnel$ember', 'running');
    const store = path.join(tmpRoot(), 'wireguard');
    fs.mkdirSync(store, { recursive: true });
    fs.writeFileSync(path.join(store, 'ember.conf'), CONF);
    const mgr = new WgManager({ corePaths: createCorePaths(installRoot(false)), runner: scm.runner,
      storeDir: store, protector: recordingProtector(), pollDelayMs: 0 });
    const after = await mgr.stop('ember');
    ok(scm.calls.some((c) => c.name === 'sc.exe' && c.args[0] === 'delete'), 'WG stop falls back to sc delete without the tool');
    ok(after.state === 'absent' && !fs.existsSync(path.join(store, 'ember.conf')),
      'WG SCM-fallback stop ends absent with the conf deleted');
    /* stop of a never-installed tunnel is a successful no-op. */
    const noop = await mgr.stop('ghost');
    ok(noop.state === 'absent', 'WG stop of an absent tunnel is a no-op success');
  }

  /* ---- never reaches RUNNING ---- */
  {
    const scm = fakeSCM();
    const base = scm.runner;
    const runner = async (name, args) => {
      const r = await base(name, args);
      if (args[0] === '/installtunnelservice') scm.services.set('AmneziaWGTunnel$ember', 'stopped');
      return r;
    };
    const mgr = new WgManager({ corePaths: createCorePaths(installRoot()), runner,
      storeDir: path.join(tmpRoot(), 'wireguard'), protector: recordingProtector(),
      pollAttempts: 3, pollDelayMs: 0 });
    let err = null;
    try { await mgr.start({ name: 'ember', confText: CONF }); } catch (e) { err = e; }
    ok(!!err && /did not reach RUNNING \(SCM state: stopped\)/.test(err.message),
      'WG start that never reaches RUNNING fails with the SCM state', err && err.message);
  }

  /* ---- DACL verify failure fails the write ---- */
  {
    const scm = fakeSCM();
    const mgr = new WgManager({ corePaths: createCorePaths(installRoot()), runner: scm.runner,
      storeDir: path.join(tmpRoot(), 'wireguard'),
      protector: recordingProtector({ known: true, protected: false }), pollDelayMs: 0 });
    let err = '';
    try { await mgr.start({ name: 'ember', confText: CONF }); } catch (e) { err = e.message; }
    ok(/DACL is not protected after the write/.test(err), 'WG unprotected-after-write store fails the start', err);
  }

  /* ---- state(): unknown when sc answers without a STATE line ---- */
  {
    const mgr = new WgManager({ corePaths: createCorePaths(installRoot()),
      runner: async () => ({ out: 'some unexpected answer', err: null }),
      storeDir: path.join(tmpRoot(), 'wireguard'), protector: recordingProtector(), pollDelayMs: 0 });
    const st = await mgr.state('ember');
    ok(st.state === 'unknown' && st.running === false, 'WG state says unknown instead of guessing');
  }

  console.log('--- wg2050: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
