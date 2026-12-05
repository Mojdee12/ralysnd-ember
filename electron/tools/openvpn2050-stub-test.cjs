'use strict';
/* BUILD 2050 — Workstream C stub locks: openvpn-manager
 * (R-16/R-17/R-18, R-19; migration §2.5 checklist, 11 items).
 * The management channel is a fake socket fed the REAL byte
 * stream shape — including the daemon's UNTERMINATED
 * "ENTER PASSWORD:" prompt (15 bytes, no CRLF; the 2048 wire
 * capture) split across chunks. tapctl is scripted over both
 * listing forms. The daemon itself is a fake proc; its log
 * file is real, so the tailer + final-drain order is proven
 * against the filesystem. Exit code is the gate. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const hostDir = path.join(__dirname, '..', 'host');
const { createCorePaths } = require(path.join(hostDir, 'core-paths'));
const { OpenvpnManager, checkOvpnConfigText, checkOvpnConfigFile, configSetsVerb,
  parseTapctlList, sweepOvpnResidue, ADAPTER_NAME, defaultTapctlRunner, decodeTapctlOutput,
  tapctlFailureText } = require(path.join(hostDir, 'openvpn-manager'));

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const captureLog = () => { const lines = []; return { lines, log: (l) => lines.push(String(l)),
  text: () => lines.join('\n') }; };

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'ovpn2050-')); }
function installRoot() {
  const root = tmpDir();
  fs.mkdirSync(path.join(root, 'openvpn'), { recursive: true });
  fs.writeFileSync(path.join(root, 'openvpn', 'openvpn.exe'), 'fake');
  fs.writeFileSync(path.join(root, 'openvpn', 'tapctl.exe'), 'fake');
  return root;
}
function recordingProtector() {
  const rec = { secured: [] };
  return { rec,
    secureFile(p) { rec.secured.push(p); return null; },
    secureDir() { return null; },
    verifyProtected() { return { known: true, protected: true }; } };
}
function fakeProc() {
  const rec = { starts: [], stops: [] };
  return { rec,
    async start(spec) { rec.starts.push(spec); return { name: spec.name, running: true, pid: 777, exitCode: -1, exited: false }; },
    async stop(name) { rec.stops.push(name); return { name, running: false, exitCode: 0, exited: true }; },
    state(name) {
      const stopped = rec.stops.includes(name);
      return { name, running: !stopped, pid: 777, exitCode: stopped ? 0 : -1, exited: stopped };
    } };
}
/* The fake management socket: writes are captured; the test
 * pushes daemon bytes with feed(). */
function fakeSocket() {
  const s = new EventEmitter();
  s._fake = true;
  s.writes = [];
  s.write = (data, cb) => { s.writes.push(String(data)); if (cb) cb(null); return true; };
  s.destroy = () => { s.emit('close'); };
  s.feed = (str) => s.emit('data', Buffer.from(str, 'utf8'));
  s.writtenText = () => s.writes.join('');
  return s;
}
const LIST_OURS_ONELINE = '{11111111-2222-3333-4444-555555555555}\t' + ADAPTER_NAME + '\r\n';
const LIST_FOREIGN_ONELINE = '{aaaaaaaa-0000-0000-0000-000000000001}\tSome Other VPN\r\n';
const LIST_FOREIGN_BLOCK = '{bbbbbbbb-0000-0000-0000-000000000002}\r\nForeign TAP\r\nTAP-Windows Adapter V9\r\n\r\n';
function scriptedTapctl(script) {
  const calls = [];
  const runner = async (p, args) => {
    calls.push({ path: p, args: args.slice() });
    const next = script.shift();
    if (!next) return { out: '', err: new Error('unscripted tapctl ' + args.join(' ')) };
    return next;
  };
  return { calls, runner };
}
const GOOD_CONF = 'client\ndev tun\nproto udp\nremote 1.2.3.4 1194\nverb 3\n';
function writeConf(text) {
  const p = path.join(tmpDir(), 'profile.ovpn');
  fs.writeFileSync(p, text);
  return p;
}
function makeMgr(over) {
  over = over || {};
  const events = [];
  const mgr = new OpenvpnManager(Object.assign({
    corePaths: createCorePaths(installRoot()),
    log: captureLog(),
    emit: (ev) => events.push(ev),
    procManager: fakeProc(),
    protector: recordingProtector(),
    tapctlRunner: scriptedTapctl([{ out: LIST_OURS_ONELINE, err: null }]).runner,
    platform: 'win32',
    tempDir: tmpDir(),
    budgets: { attach: 2000, greet: 2000, retry: 25, promptGrace: 120, tailPoll: 25 },
  }, over));
  mgr.testEvents = events;
  return mgr;
}
async function until(fn, ms) {
  const until = Date.now() + (ms || 3000);
  for (;;) { if (fn()) return true; if (Date.now() > until) return false; await sleep(10); }
}

async function main() {
  /* ---- §2.5 item 1: the sanitiser ---- */
  const blocked = ['plugin', 'up', 'down', 'client-connect', 'client-disconnect', 'script-security',
    'management', 'learn-address', 'ipchange', 'route-up', 'route-pre-down', 'tls-verify',
    'auth-user-pass-verify', 'daemon', 'log', 'log-append', 'writepid', 'ifconfig-pool-persist', 'status'];
  let allBlocked = true;
  for (const d of blocked) {
    let msg = '';
    try { checkOvpnConfigText('client\n' + d + ' something\n'); } catch (e) { msg = e.message; }
    if (!msg.includes('"' + d + '"')) allBlocked = false;
  }
  ok(allBlocked, 'OVPN sanitiser refuses every blocked directive, naming it');
  {
    let msg = '';
    try { checkOvpnConfigText('  Management 127.0.0.1 7505\n'); } catch (e) { msg = e.message; }
    ok(/"management"/.test(msg), 'OVPN sanitiser is case/whitespace tolerant', msg);
    let glued = '';
    try { checkOvpnConfigText('status=/tmp/x\n'); } catch (e) { glued = e.message; }
    ok(/"status"/.test(glued), 'OVPN sanitiser splits =-glued directive names', glued);
    ok(checkOvpnConfigText('# up is mentioned in a comment\n; down too\nclient\nremote x 1\n') === null,
      'OVPN sanitiser skips comment lines and accepts a clean config');
    let payload = '';
    try { checkOvpnConfigText('<ca>\nup /evil\n</ca>\n'); } catch (e) { payload = e.message; }
    ok(/"up"/.test(payload), 'OVPN sanitiser scans inline <block> payload lines too', payload);
    ok(configSetsVerb(writeConf('client\nverb 4\n')) === true, 'OVPN configSetsVerb sees a config verb');
    ok(configSetsVerb(writeConf(GOOD_CONF.replace('verb 3', 'remote-cert-tls server'))) === false,
      'OVPN configSetsVerb false when the config sets none');
    ok(checkOvpnConfigFile(path.join(tmpDir(), 'missing.ovpn')) === null,
      'OVPN unreadable config is not scanned (the daemon will fail loudly)');
  }

  /* ---- tapctl list parsing, both forms ---- */
  {
    const one = parseTapctlList(LIST_FOREIGN_ONELINE);
    ok(one.length === 1 && one[0].name === 'Some Other VPN' && one[0].driver === '',
      'OVPN one-line foreign adapter: driver unknown');
    const ours = parseTapctlList(LIST_OURS_ONELINE);
    ok(ours.length === 1 && ours[0].driver === 'wintun', 'OVPN one-line own adapter: wintun by construction');
    const block = parseTapctlList(LIST_FOREIGN_BLOCK);
    ok(block.length === 1 && block[0].driver === 'tap-windows6', 'OVPN block form derives tap-windows6 from the description');
    const dco = parseTapctlList('{g}\r\nX\r\nOpenVPN Data Channel Offload\r\n\r\n');
    ok(dco.length === 1 && dco[0].driver === 'ovpn-dco', 'OVPN block form derives ovpn-dco');
    const unknown = parseTapctlList('{g}\r\nX\r\nSome Mystery Driver\r\n\r\n');
    ok(unknown.length === 0, 'OVPN block form skips adapters whose driver cannot be named');
  }

  /* ---- §2.5 items 1+2: refusals happen before any tapctl/spawn ---- */
  {
    const tap = scriptedTapctl([]);
    const proc = fakeProc();
    const mgr = makeMgr({ tapctlRunner: tap.runner, procManager: proc,
      corePaths: createCorePaths(installRoot()) });
    let err = '';
    try { await mgr.start({ name: 's1', exe: '/evil/openvpn.exe', configPath: writeConf(GOOD_CONF) }); }
    catch (e) { err = e.message; }
    ok(/outside every registered app folder/.test(err), 'OVPN unvalidated exe refused (A-1)', err);
    ok(tap.calls.length === 0 && proc.rec.starts.length === 0,
      'OVPN exe validation runs BEFORE any tapctl invocation or spawn');
    let err2 = '';
    try { await mgr.start({ name: 's1', exe: mgr.corePaths.path('openvpn'), configPath: writeConf('client\nplugin /x.so\n') }); }
    catch (e) { err2 = e.message; }
    ok(/"plugin"/.test(err2), 'OVPN blocked config refused at start', err2);
    ok(tap.calls.length === 0 && proc.rec.starts.length === 0,
      'OVPN sanitiser refusal precedes tapctl and spawn');
    const bare = new OpenvpnManager({ log: captureLog(), emit: () => {}, procManager: proc,
      protector: recordingProtector(), tapctlRunner: tap.runner, tempDir: tmpDir() });
    let err3 = '';
    try { await bare.start({ name: 's1', exe: 'whatever', configPath: writeConf(GOOD_CONF) }); }
    catch (e) { err3 = e.message; }
    ok(/no root set to validate/.test(err3), 'OVPN rootless manager fails closed (A-1)', err3);
  }

  /* ---- §2.5 item 3: adapter provisioning order ---- */
  {
    // reuse ours (one-line) — no create
    const tap = scriptedTapctl([{ out: LIST_OURS_ONELINE, err: null }]);
    const mgr = makeMgr({ tapctlRunner: tap.runner });
    const a = await mgr.provisionAdapter();
    ok(a.name === ADAPTER_NAME && a.driver === 'wintun' && tap.calls.length === 1,
      'OVPN existing own adapter is reused, no create');
    ok(tap.calls[0].path.endsWith(path.join('openvpn', 'tapctl.exe')),
      'OVPN tapctl is executed from beside the validated exe (core-paths)');
    // create ours
    const tap2 = scriptedTapctl([{ out: LIST_FOREIGN_ONELINE, err: null }, { out: '', err: null },
      { out: LIST_OURS_ONELINE, err: null }]);
    const mgr2 = makeMgr({ tapctlRunner: tap2.runner });
    const a2 = await mgr2.provisionAdapter();
    ok(a2.name === ADAPTER_NAME && a2.driver === 'wintun', 'OVPN adapter created when absent');
    ok(JSON.stringify(tap2.calls[1].args) === JSON.stringify(['create', '--hwid', 'wintun', '--name', ADAPTER_NAME]),
      'OVPN create uses --hwid wintun and the exact name');
    // create fails → adopt foreign with a KNOWN driver (block form)
    const tap3 = scriptedTapctl([{ out: LIST_FOREIGN_BLOCK, err: null },
      { out: 'denied', err: new Error('denied') }]);
    const mgr3 = makeMgr({ tapctlRunner: tap3.runner });
    const a3 = await mgr3.provisionAdapter();
    ok(a3.name === 'Foreign TAP' && a3.driver === 'tap-windows6',
      'OVPN create failure adopts a foreign adapter only with its known driver');
    // create fails → foreign one-line (unknown driver) is NEVER adopted
    const tap4 = scriptedTapctl([{ out: LIST_FOREIGN_ONELINE, err: null },
      { out: 'denied', err: new Error('denied') }]);
    const mgr4 = makeMgr({ tapctlRunner: tap4.runner });
    let err = '';
    try { await mgr4.provisionAdapter(); } catch (e) { err = e.message; }
    ok(/tapctl create/.test(err), 'OVPN unknown-driver foreign adapter is never adopted', err);
  }

  /* ---- full session: argv, pw file, prompt-aware handshake, states, tailer, stop ---- */
  {
    const proc = fakeProc();
    const prot = recordingProtector();
    const sock = fakeSocket();
    const tempDir = tmpDir();
    const mgr = makeMgr({ procManager: proc, protector: prot, tempDir, dial: () => sock });
    const confPath = writeConf(GOOD_CONF.replace('verb 3\n', ''));   // no verb → --verb 3 injected
    const st0 = await mgr.start({ name: 'sess', exe: mgr.corePaths.path('openvpn'), configPath: confPath });
    await sleep(60);   // the attach pump is listening now (a real socket buffers; the fake would drop early bytes)
    ok(st0.state === 'starting', 'OVPN start returns the starting state');
    const spec = proc.rec.starts[0];
    ok(spec.name === 'ovpn-sess' && spec.exe === 'openvpn' && spec.stdin === true,
      'OVPN daemon spawned as proc ovpn-<name> with stdin held');
    const pwFile = spec.args[spec.args.indexOf('--management') + 3];
    const logFile = spec.args[spec.args.indexOf('--log-append') + 1];
    const wantArgs = ['--config', confPath, '--management', '127.0.0.1', spec.args[4], pwFile,
      '--management-hold', '--connect-retry-max', '1', '--log-append', logFile,
      '--verb', '3', '--windows-driver', 'wintun', '--dev-node', ADAPTER_NAME];
    ok(JSON.stringify(spec.args) === JSON.stringify(wantArgs),
      'OVPN spawn argv matches the frozen shape, adapter pins appended last', JSON.stringify(spec.args));
    ok(/^\d+$/.test(spec.args[4]) && spec.args[4] !== '0', 'OVPN mgmt port is a fresh loopback port');
    /* §2.5 item 5: the password file lifecycle */
    ok(/^ember-ovpn-mgmt-[0-9a-f]{24}\.pw$/.test(path.basename(pwFile)) && path.dirname(pwFile) === tempDir,
      'OVPN mgmt password file: unpredictable name in %TEMP%');
    const pwText = fs.readFileSync(pwFile, 'utf8');
    ok(/^[0-9a-f]{48}\n$/.test(pwText), 'OVPN mgmt password is 24 crypto-random bytes, hex, in the file only');
    ok(!spec.args.join(' ').includes(pwText.trim()), 'OVPN the password itself is never an argument');
    ok(prot.rec.secured.some((p) => p.endsWith('.stage')), 'OVPN pw/log files were DACL-protected while staged');
    ok(fs.existsSync(logFile), 'OVPN daemon log file staged beside the pw file');

    /* The real byte stream: >INFO greeting, then the
     * UNTERMINATED prompt split across two chunks. */
    sock.feed('>INFO:OpenVPN Management Interface Version 5 -- type \'help\' for more info\r\n');
    sock.feed('ENTER PASS');
    await sleep(30);
    ok(sock.writes.length === 0, 'OVPN no password sent before the prompt completes');
    sock.feed('WORD:');
    ok(await until(() => sock.writes.length >= 1), 'OVPN unterminated ENTER PASSWORD: prompt answered');
    ok(sock.writes[0] === pwText.trim() + '\r\n', 'OVPN the password is answered on its own line');
    sock.feed('SUCCESS: password is correct\r\n>HOLD:Waiting for hold release:0\r\n');
    ok(await until(() => sock.writes.length >= 4), 'OVPN handshake completes on SUCCESS');
    ok(sock.writes[1] === 'state on\r\n' && sock.writes[2] === 'bytecount 1\r\n' && sock.writes[3] === 'hold release\r\n',
      'OVPN state on + bytecount 1 + hold release, in order');
    ok(mgr.state('sess').state === 'connecting', 'OVPN state is connecting after hold release');
    sock.feed('>STATE:1700000000,CONNECTED,SUCCESS,10.8.0.2,203.0.113.7,1194\r\n');
    ok(await until(() => mgr.state('sess').state === 'connected'), 'OVPN >STATE line is processed');
    const cs = mgr.state('sess');
    ok(cs.state === 'connected' && cs.connected === true, 'OVPN >STATE CONNECTED is the Connected source');
    ok(mgr.testEvents.some((e) => e.event === 'ovpn.state' && e.data.connected === true && e.data.state === 'connected'),
      'OVPN ovpn.state event published with connected=true');
    sock.feed('>BYTECOUNT:1024,2048\r\n');
    await until(() => mgr.state('sess').down === 1024);
    const bs = mgr.state('sess');
    ok(bs.down === 1024 && bs.up === 2048, 'OVPN >BYTECOUNT carries down/up');

    /* §2.5 item 5/R-17: the tailer streams the daemon log. */
    fs.appendFileSync(logFile, 'daemon line one\n');
    ok(await until(() => mgr.testEvents.some((e) => e.event === 'proc.output' &&
      e.data.name === 'ovpn-sess' && e.data.line === 'daemon line one')),
      'OVPN tailer re-emits daemon log lines as proc.output');

    /* §2.5 item 9: stop — ordered + idempotent; final drain BEFORE deletion. */
    fs.appendFileSync(logFile, 'daemon final words\n');
    const stopped = await mgr.stop('sess');
    ok(sock.writes[sock.writes.length - 1] === 'signal SIGTERM\r\n', 'OVPN stop sends signal SIGTERM first');
    ok(proc.rec.stops.length === 1 && proc.rec.stops[0] === 'ovpn-sess', 'OVPN daemon stopped exactly once');
    ok(mgr.testEvents.some((e) => e.event === 'proc.output' && e.data.line === 'daemon final words'),
      'OVPN tailer final drain delivered the last lines BEFORE file deletion');
    ok(!fs.existsSync(pwFile) && !fs.existsSync(logFile), 'OVPN pw/log files deleted at session end, after the drain');
    ok(stopped.state === 'exited', 'OVPN stop returns the exited state');
    const again = await mgr.stop('sess');
    ok(again.state === 'exited' && proc.rec.stops.length === 1, 'OVPN stop is idempotent');
  }

  /* ---- handshake variants ---- */
  {
    // prompt FIRST, alone (the captured real-daemon shape)
    const sock = fakeSocket();
    const mgr = makeMgr({ dial: () => sock });
    await mgr.start({ name: 'p1', exe: mgr.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    await sleep(60);
    sock.feed('ENTER PASSWORD:');
    ok(await until(() => sock.writes.length >= 1), 'OVPN prompt-first stream (no >INFO) is answered');
    sock.feed('SUCCESS: password is correct\r\n');
    ok(await until(() => mgr.state('p1').state === 'connecting'), 'OVPN prompt-first handshake completes');
    await mgr.stop('p1');
    // wrong password: the daemon re-prompts → refusal verdict
    const sock2 = fakeSocket();
    const proc2 = fakeProc();
    const mgr2 = makeMgr({ dial: () => sock2, procManager: proc2 });
    await mgr2.start({ name: 'p2', exe: mgr2.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    await sleep(60);
    sock2.feed('ENTER PASSWORD:');
    await until(() => sock2.writes.length >= 1);
    sock2.feed('ENTER PASSWORD:');
    ok(await until(() => mgr2.state('p2').state === 'failed'), 'OVPN re-prompt after a wrong password fails the session');
    ok(/refused the session password/.test(mgr2.state('p2').message || ''),
      'OVPN refusal wording matches ovpn.go', mgr2.state('p2').message);
    ok(proc2.rec.stops.length === 1, 'OVPN failed handshake tears the daemon down');
    // no-prompt daemon: greeting only, grace expires → success
    const sock3 = fakeSocket();
    const mgr3 = makeMgr({ dial: () => sock3 });
    await mgr3.start({ name: 'p3', exe: mgr3.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    await sleep(60);
    sock3.feed('>INFO:OpenVPN Management Interface Version 5\r\n');
    ok(await until(() => sock3.writes.some((w) => w === 'state on\r\n'), 3000),
      'OVPN no-prompt daemon: greeting + grace completes the handshake');
    await mgr3.stop('p3');
    // auth detection (R-19: detection kept, answering dropped)
    const sock4 = fakeSocket();
    const mgr4 = makeMgr({ dial: () => sock4 });
    await mgr4.start({ name: 'p4', exe: mgr4.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    await sleep(60);
    sock4.feed('ENTER PASSWORD:');
    await until(() => sock4.writes.length >= 1);
    sock4.feed('SUCCESS: password is correct\r\n');
    await until(() => mgr4.state('p4').state === 'connecting');
    sock4.feed('>PASSWORD:Need \'Auth\' username/password\r\n');
    ok(await until(() => mgr4.state('p4').state === 'auth'), 'OVPN >PASSWORD Need Auth paints the auth state (detection kept)');
    ok(typeof mgr4.auth === 'undefined', 'OVPN there is NO auth method (R-19: the verb is dropped)');
    await mgr4.stop('p4');
  }

  /* ---- attach failure: the channel never opens ---- */
  {
    const proc = fakeProc();
    const mgr = makeMgr({ procManager: proc, dial: () => { throw new Error('ECONNREFUSED'); },
      budgets: { attach: 300, greet: 500, retry: 40, promptGrace: 60, tailPoll: 25 } });
    await mgr.start({ name: 'dead', exe: mgr.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    ok(await until(() => mgr.state('dead').state === 'failed', 4000), 'OVPN mgmt channel never opens → failed');
    ok(mgr.state('dead').message === 'the management channel never opened', 'OVPN attach failure wording matches ovpn.go');
    ok(proc.rec.stops.length === 1, 'OVPN attach failure stops the daemon (no orphan)');
  }

  /* ---- TIER-(B) FIX 8: a daemon fatal surfaces in state ----
   * CI run 14 (46577456286): the real daemon died on a config
   * fatal and the state carried only the generic sentence.
   * Now: the attach loop bails the moment the daemon process
   * is seen exited (it never burns the budget on a corpse),
   * and the failure message carries the exit code plus the
   * daemon's own drained log lines, verbatim. */
  {
    // a proc whose daemon has already exited (exit code 1)
    const dyingProc = () => {
      const p = fakeProc();
      const orig = p.state.bind(p);
      p.state = (n) => {
        const st = orig(n);
        if (p.rec.starts.length) { st.running = false; st.exited = true; st.exitCode = 1; }
        return st;
      };
      return p;
    };
    const proc = dyingProc();
    const mgr = makeMgr({ procManager: proc, dial: () => { throw new Error('ECONNREFUSED'); },
      budgets: { attach: 30000, greet: 500, retry: 40, promptGrace: 60, tailPoll: 25 } });
    const t0 = Date.now();
    await mgr.start({ name: 'fatal', exe: mgr.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    const logFile = proc.rec.starts[0].args[proc.rec.starts[0].args.indexOf('--log-append') + 1];
    const FATAL_LINE = 'Options error: You must define CA file (--ca) or CA path (--capath) and/or peer fingerprint verification (--peer-fingerprint)';
    fs.appendFileSync(logFile, FATAL_LINE + '\n');
    ok(await until(() => mgr.state('fatal').state === 'failed', 5000),
      'OVPN FIX8 daemon death during attach → failed (no full-budget burn)');
    ok(Date.now() - t0 < 15000, 'OVPN FIX8 attach bails early on daemon exit (budget was 30000 ms)', String(Date.now() - t0));
    const msg = mgr.state('fatal').message || '';
    ok(msg.startsWith('the management channel never opened'), 'OVPN FIX8 failure keeps the Go wording as its prefix', msg);
    ok(msg.includes('exit code 1'), 'OVPN FIX8 failure message carries the daemon exit code', msg);
    ok(msg.includes(FATAL_LINE), 'OVPN FIX8 failure message carries the daemon fatal line VERBATIM', msg);
    // a still-running daemon whose socket never opens: its log
    // lines ride too, after the budget, wording prefix intact
    const proc2 = fakeProc();
    const mgr2 = makeMgr({ procManager: proc2, dial: () => { throw new Error('ECONNREFUSED'); },
      budgets: { attach: 300, greet: 500, retry: 40, promptGrace: 60, tailPoll: 25 } });
    await mgr2.start({ name: 'mute', exe: mgr2.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    const logFile2 = proc2.rec.starts[0].args[proc2.rec.starts[0].args.indexOf('--log-append') + 1];
    fs.appendFileSync(logFile2, 'daemon grumble: still starting\n');
    ok(await until(() => mgr2.state('mute').state === 'failed', 4000), 'OVPN FIX8 silent-socket daemon → failed after budget');
    const msg2 = mgr2.state('mute').message || '';
    ok(msg2.startsWith('the management channel never opened') && msg2.includes('daemon grumble: still starting'),
      'OVPN FIX8 never-opened message carries the running daemon\'s log tail', msg2);
  }

  /* ---- TIER-(B) FIX 10: tapctl's voice + refusal parity ----
   * CI run 15 (46584360138): leg (vii) PASSED. CI run 16
   * (46588606800): the same leg failed instantly —
   * "tapctl list: Command failed: <path>\tapctl.exe list
   * (output: )" — no exit code, no stderr, no way to tell a
   * SetupAPI enumeration failure (tap_list_adapters hard-
   * fails ONLY on SetupDiGetClassDevsEx /
   * SetupDiGetDeviceInfoListDetail; per-device and
   * per-driver errors are skipped in tap.c) from a missing
   * driver. Go's shape (ovpn.go provisionOvpnAdapter +
   * tapctlRunner's CombinedOutput) was: REFUSE on a list
   * failure (no fall-through to create), worded
   * "tapctl list: exit status N (output: <combined>)".
   * The port's refusal was already Go's; its WORDING was
   * Node's err.message, which drops err.code entirely. */
  {
    // refusal parity: list failure refuses, create is NEVER attempted
    const tap = scriptedTapctl([{ out: '', stderr: '', code: 1,
      err: Object.assign(new Error('Command failed: tapctl.exe list'), { code: 1 }) }]);
    const mgr = makeMgr({ tapctlRunner: tap.runner });
    let err = '';
    try { await mgr.provisionAdapter(); } catch (e) { err = e.message; }
    ok(tap.calls.length === 1, 'OVPN FIX10 list failure refuses — no fall-through to tapctl create (Go parity)', JSON.stringify(tap.calls));
    ok(err.startsWith('tapctl list: exit status 1'), 'OVPN FIX10 list refusal leads with the Go shape + exit code', err);
    ok(err.includes('(output: )') && err.includes('stderr: <empty>'),
      'OVPN FIX10 a silent tapctl is SAID to be silent (run-16 shape), not left blank', err);
    // stderr voice: carried verbatim, separately named
    const tap2 = scriptedTapctl([{ out: '', stderr: 'Enumerating TUN/TAP adapters failed (error 0x4242).', code: 1,
      err: Object.assign(new Error('Command failed: tapctl.exe list'), { code: 1 }) }]);
    const mgr2 = makeMgr({ tapctlRunner: tap2.runner });
    let err2 = '';
    try { await mgr2.provisionAdapter(); } catch (e) { err2 = e.message; }
    ok(err2.includes('exit status 1') && err2.includes('Enumerating TUN/TAP adapters failed (error 0x4242).'),
      'OVPN FIX10 list refusal carries tapctl\'s stderr verbatim', err2);
    // create refusal: same shape
    const tap3 = scriptedTapctl([{ out: LIST_FOREIGN_ONELINE, err: null },
      { out: '', stderr: 'Creating TUN/TAP adapter failed (error 0x9999).', code: 1,
        err: Object.assign(new Error('Command failed: tapctl.exe create'), { code: 1 }) }]);
    const mgr3 = makeMgr({ tapctlRunner: tap3.runner });
    let err3 = '';
    try { await mgr3.provisionAdapter(); } catch (e) { err3 = e.message; }
    ok(err3.startsWith('tapctl create --hwid wintun --name "' + ADAPTER_NAME + '": exit status 1') &&
      err3.includes('Creating TUN/TAP adapter failed (error 0x9999).'),
      'OVPN FIX10 create refusal carries exit code + stderr in the Go shape', err3);
    // the real default runner, against a real child process:
    // exit code + stderr are captured, not dropped
    const r = await defaultTapctlRunner(process.execPath,
      ['-e', 'process.stderr.write("tapctl-ish grumble"); process.exit(3)']);
    ok(r.code === 3 && r.err && r.stderr.includes('tapctl-ish grumble') && r.out.includes('tapctl-ish grumble'),
      'OVPN FIX10 default runner captures the real exit code + stderr of a failing child', JSON.stringify({ code: r.code, stderr: r.stderr }));
    ok(tapctlFailureText('tapctl list', r).includes('tapctl list: exit status 3'),
      'OVPN FIX10 failure text renders the real runner\'s exit status');
    // wide (UTF-16LE) pipe output is recovered, not trimmed to nothing
    const r2 = await defaultTapctlRunner(process.execPath,
      ['-e', 'process.stderr.write(Buffer.from("Enumerating adapters failed (error 0x2).", "utf16le")); process.exit(1)']);
    ok(r2.stderr.includes('Enumerating adapters failed (error 0x2).'),
      'OVPN FIX10 wide (UTF-16LE) tapctl output is decoded back to readable text', JSON.stringify(r2.stderr));
    ok(decodeTapctlOutput(Buffer.from('plain ascii', 'utf8')) === 'plain ascii',
      'OVPN FIX10 plain UTF-8 output decodes unchanged');
  }

  /* ---- §2.5 item 10: the startup residue sweep (exposed, not wired) ---- */
  {
    const dir = tmpDir();
    for (const n of ['ember-ovpn-mgmt-abc.pw', 'ember-ovpn-mgmt-x.stage', 'ember-ovpn-dead.log', 'ember-ovpn-log-y.stage']) {
      fs.writeFileSync(path.join(dir, n), 'x');
    }
    fs.writeFileSync(path.join(dir, 'unrelated.txt'), 'x');
    const swept = sweepOvpnResidue(dir);
    ok(swept === 4 && fs.existsSync(path.join(dir, 'unrelated.txt')),
      'OVPN residue sweep removes only the mgmt pw/log shapes');
  }

  /* ---- BUILD 2056 CI FIX (run 47461244496): converge-on-start
   * runs async and can land after THIS run's manager staged a
   * live session — the sweep must keep the live pw/log files
   * and still collect dead residue, before AND after the
   * session ends. ---- */
  {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'ember-ovpn-mgmt-stale.pw'), 'x');
    const sock = fakeSocket();
    const mgr = makeMgr({ dial: () => sock, tempDir: dir });
    await mgr.start({ name: 'live', exe: mgr.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    await sleep(60);
    const s = mgr.sessions.get('live');
    const pw = s && s.pwFile, lg = s && s.logFile;
    ok(!!s && fs.existsSync(pw) && fs.existsSync(lg),
      'OVPN 2056 a live session stages its pw + log files in %TEMP%');
    const live = mgr.liveStagedFiles();
    ok(live.includes(pw) && live.includes(lg),
      'OVPN 2056 liveStagedFiles() names the live session\'s pw + log files');
    const swept = sweepOvpnResidue(dir, live);
    ok(fs.existsSync(pw) && fs.existsSync(lg) &&
       !fs.existsSync(path.join(dir, 'ember-ovpn-mgmt-stale.pw')) && swept === 1,
      'OVPN 2056 the wired sweep keeps the live pw + log, sweeps the stale residue, counts only what it swept');
    await mgr.stop('live');
    ok(mgr.liveStagedFiles().length === 0 && !fs.existsSync(pw) && !fs.existsSync(lg),
      'OVPN 2056 session end unlinks the files and empties the live staged set');
    /* If the formerly-live names somehow remain after the
     * session ended (the dead-run case), a later sweep DOES
     * collect them — the M-4 behaviour is unchanged. */
    fs.writeFileSync(pw, 'x');
    fs.writeFileSync(lg, 'x');
    const swept2 = sweepOvpnResidue(dir, mgr.liveStagedFiles());
    ok(swept2 === 2 && !fs.existsSync(pw) && !fs.existsSync(lg),
      'OVPN 2056 after session end the same names are dead residue and ARE swept');
  }

  /* ---- duplicate / bad-name guards ---- */
  {
    const mgr = makeMgr({});
    let err = '';
    try { await mgr.start({ name: 'Bad Name', exe: 'x', configPath: 'y' }); } catch (e) { err = e.message; }
    ok(/bad session name/.test(err), 'OVPN bad session name refused', err);
    const sock = fakeSocket();
    const mgr2 = makeMgr({ dial: () => sock });
    await mgr2.start({ name: 'dup', exe: mgr2.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    await sleep(60);
    let err2 = '';
    try { await mgr2.start({ name: 'dup', exe: mgr2.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) }); }
    catch (e) { err2 = e.message; }
    ok(/already active/.test(err2), 'OVPN duplicate session start refused', err2);
    let err3 = null;
    try { await mgr2.stop('ghost'); } catch (e) { err3 = e; }
    ok(!!err3 && err3.state && err3.state.state === 'idle', 'OVPN stop of an unknown session errors with an idle state');
    await mgr2.stop('dup');
  }

  console.log('--- openvpn2050: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
