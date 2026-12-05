'use strict';
/* BUILD 2057 — W-OVPN regression locks for openvpn-manager:
 * H-1 (JS half, shared corpus), M-2, M-3, M-4, M-11, L-1,
 * L-2, L-3, L-19. Same harness shape as
 * openvpn2050-stub-test.cjs: fake proc, fake management
 * socket fed real byte shapes, real staged files in a real
 * %TEMP%. Exit code is the gate. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const hostDir = path.join(__dirname, '..', 'host');
const { createCorePaths } = require(path.join(hostDir, 'core-paths'));
const { OpenvpnManager, BLOCKED_DIRECTIVES, checkOvpnConfigText, ADAPTER_NAME } =
  require(path.join(hostDir, 'openvpn-manager'));

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const captureLog = () => { const lines = []; return { lines, log: (l) => lines.push(String(l)),
  text: () => lines.join('\n') }; };
const unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(String((e && e.message) || e)));

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'ovpn2057-')); }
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
/* Drive a fresh session through the prompt-aware handshake
 * to the post-hold-release `connecting` state. */
async function driveToConnecting(mgr, sock, name) {
  await sleep(60);
  sock.feed('ENTER PASSWORD:');
  if (!await until(() => sock.writes.length >= 1)) return false;
  sock.feed('SUCCESS: password is correct\r\n');
  return until(() => mgr.state(name).state === 'connecting');
}

async function main() {
  /* ---- H-1 (JS half): the shared blocked-directive corpus ----
   * One corpus, two implementations (this JS leg + the Go leg
   * in core/cmd/ember-service/ovpn_corpus_test.go). Every case
   * is driven through the EXPORTED checkOvpnConfigText:
   * accept must return clean; reject must throw naming the
   * expected directive. */
  {
    ok(BLOCKED_DIRECTIVES.has('config'), 'OVPN 2057 H-1 BLOCKED_DIRECTIVES contains config');
    const corpusPath = path.join(__dirname, 'fixtures', 'ovpn-blocked-corpus.txt');
    const cases = [];
    let cur = null;
    for (const line of fs.readFileSync(corpusPath, 'utf8').split('\n')) {
      if (line.startsWith('# case: ')) {
        cur = { name: line.slice('# case: '.length).trim(), expect: null, body: [] };
        cases.push(cur);
        continue;
      }
      if (cur && cur.expect === null && cur.body.length === 0 && line.startsWith('# expect: ')) {
        cur.expect = line.slice('# expect: '.length).trim();
        continue;
      }
      if (cur) cur.body.push(line);
    }
    const headerCount = fs.readFileSync(corpusPath, 'utf8').split('\n')
      .filter((l) => l.startsWith('# case: ')).length;
    ok(cases.length === headerCount && cases.length > 0 && cases.every((c) => c.expect),
      'OVPN 2057 H-1 corpus: the parser consumes every case header in the file', String(cases.length));
    let bad = '';
    for (const c of cases) {
      const text = c.body.join('\n');
      let thrown = '';
      try { checkOvpnConfigText(text); } catch (e) { thrown = e.message; }
      if (c.expect === 'accept') {
        if (thrown) bad = c.name + ' should accept, threw: ' + thrown;
      } else {
        const dir = (c.expect || '').replace(/^reject\s+/, '');
        if (!thrown.includes('"' + dir + '"')) {
          bad = c.name + ' should reject naming "' + dir + '", got: ' + (thrown || '<accepted>');
        }
      }
      if (bad) break;
    }
    ok(!bad, 'OVPN 2057 H-1 corpus: every case verdicts as written (accept / reject naming the directive)', bad);
  }

  /* ---- M-2: `connected` clears on ANY transition out of
   * CONNECTED (reconnecting / auth / exiting / failed). ---- */
  {
    const sock = fakeSocket();
    const mgr = makeMgr({ dial: () => sock });
    await mgr.start({ name: 'm2', exe: mgr.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    ok(await driveToConnecting(mgr, sock, 'm2'), 'OVPN 2057 M-2 setup: session reaches connecting');
    sock.feed('>STATE:1700000000,CONNECTED,SUCCESS,10.8.0.2,203.0.113.7,1194\r\n');
    ok(await until(() => mgr.state('m2').connected === true), 'OVPN 2057 M-2 CONNECTED sets connected=true');
    sock.feed('>STATE:1700000001,RECONNECTING,,,,,\r\n');
    ok(await until(() => mgr.state('m2').state === 'connecting' && mgr.state('m2').connected === false),
      'OVPN 2057 M-2 RECONNECTING clears connected');
    sock.feed('>STATE:1700000002,CONNECTED,SUCCESS,10.8.0.2,203.0.113.7,1194\r\n');
    ok(await until(() => mgr.state('m2').connected === true), 'OVPN 2057 M-2 second CONNECTED re-sets connected');
    sock.feed('>STATE:1700000003,AUTH,,,,,\r\n');
    ok(await until(() => mgr.state('m2').state === 'auth' && mgr.state('m2').connected === false),
      'OVPN 2057 M-2 AUTH clears connected');
    sock.feed('>STATE:1700000004,CONNECTED,SUCCESS,10.8.0.2,203.0.113.7,1194\r\n');
    await until(() => mgr.state('m2').connected === true);
    sock.feed('>STATE:1700000005,EXITING,,,,,\r\n');
    ok(await until(() => mgr.state('m2').state === 'exited' && mgr.state('m2').connected === false),
      'OVPN 2057 M-2 EXITING clears connected');
    const stopped = await mgr.stop('m2');
    ok(stopped.state === 'exited' && stopped.connected === false,
      'OVPN 2057 M-2 stop() snapshot during exit reports connected=false');
  }

  /* ---- M-3a: a socket write failure on the post-handshake
   * sends tears the session down and marks it failed. ---- */
  {
    const proc = fakeProc();
    const sock = fakeSocket();
    let writes = 0;
    sock.write = (data, cb) => {
      writes++;
      sock.writes.push(String(data));
      if (cb) cb(writes === 1 ? null : new Error('EPIPE: broken pipe'));
      return true;
    };
    const mgr = makeMgr({ procManager: proc, dial: () => sock });
    await mgr.start({ name: 'm3', exe: mgr.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    await sleep(60);
    sock.feed('ENTER PASSWORD:');
    await until(() => sock.writes.length >= 1);
    sock.feed('SUCCESS: password is correct\r\n');
    ok(await until(() => mgr.state('m3').state === 'failed'),
      'OVPN 2057 M-3 post-handshake write failure marks the session failed (never eternal starting)');
    ok(/broke during start/.test(mgr.state('m3').message || ''),
      'OVPN 2057 M-3 failure message names the broken channel', mgr.state('m3').message);
    ok(proc.rec.stops.length === 1, 'OVPN 2057 M-3 teardown stopped the daemon (hold released via stop)');
  }

  /* ---- M-3b: an unexpected throw out of _attach is caught
   * by the attachPromise handler — teardown + failed, no
   * unhandled rejection. Here proc.state explodes on the
   * post-loop read, a path _attach does not guard itself. ---- */
  {
    const rec = { starts: [], stops: [] };
    const explodingProc = { rec,
      async start(spec) { rec.starts.push(spec); return { name: spec.name, running: true, pid: 777, exitCode: -1, exited: false }; },
      async stop(name) { rec.stops.push(name); return { name, running: false, exitCode: 0, exited: true }; },
      state(name) {
        if (rec.starts.length) throw new Error('proc state exploded');
        return { name, running: true, pid: 777, exitCode: -1, exited: false };
      } };
    const sock = fakeSocket();
    const mgr = makeMgr({ procManager: explodingProc, dial: () => sock });
    await mgr.start({ name: 'm3b', exe: mgr.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    ok(await driveToConnecting(mgr, sock, 'm3b'), 'OVPN 2057 M-3b setup: session reaches connecting');
    sock.destroy();   // channel closes → the post-loop proc.state read throws out of _attach
    ok(await until(() => mgr.state('m3b').state === 'failed'),
      'OVPN 2057 M-3 attachPromise catch marks the session failed on an unexpected attach throw');
    ok(/attach failed/.test(mgr.state('m3b').message || ''),
      'OVPN 2057 M-3 attach failure message names the attach failure', mgr.state('m3b').message);
    ok(rec.stops.length === 1, 'OVPN 2057 M-3 attachPromise catch ran the teardown (daemon stopped)');
  }

  /* ---- M-4: a daemon-stop failure is surfaced, the state
   * is NOT painted exited, and stop() stays retryable. ---- */
  {
    const rec = { starts: [], stops: [] };
    let stopAttempts = 0;
    const flakyProc = { rec,
      async start(spec) { rec.starts.push(spec); return { name: spec.name, running: true, pid: 777, exitCode: -1, exited: false }; },
      async stop(name) {
        stopAttempts++;
        rec.stops.push(name);
        if (stopAttempts === 1) throw new Error('sc stop failed: access denied');
        return { name, running: false, exitCode: 0, exited: true };
      },
      state(name) {
        const stopped = stopAttempts >= 2;
        return { name, running: !stopped, pid: 777, exitCode: stopped ? 0 : -1, exited: stopped };
      } };
    const sock = fakeSocket();
    const mgr = makeMgr({ procManager: flakyProc, dial: () => sock });
    await mgr.start({ name: 'm4', exe: mgr.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    ok(await driveToConnecting(mgr, sock, 'm4'), 'OVPN 2057 M-4 setup: session reaches connecting');
    let err = '';
    try { await mgr.stop('m4'); } catch (e) { err = e.message; }
    ok(/access denied/.test(err), 'OVPN 2057 M-4 stop() surfaces the daemon-stop failure', err);
    ok(mgr.state('m4').state !== 'exited', 'OVPN 2057 M-4 state is NOT painted exited after a failed stop',
      mgr.state('m4').state);
    ok(mgr.sessions.get('m4')._daemonStopped === false,
      'OVPN 2057 M-4 _daemonStopped stays false after a failed stop');
    const second = await mgr.stop('m4');
    ok(stopAttempts === 2 && second.state === 'exited',
      'OVPN 2057 M-4 a second stop() retries the daemon stop and succeeds');
  }

  /* ---- M-11: management-port TOCTOU — the daemon dies on
   * its bind (port taken between probe and bind); the start
   * retries ONCE on a fresh port and succeeds, fast. ---- */
  {
    const rec = { starts: [], stops: [] };
    let daemonDead = false, stopsAtLastStart = 0;
    const collisionProc = { rec,
      async start(spec) { stopsAtLastStart = rec.stops.length; rec.starts.push(spec); return { name: spec.name, running: true, pid: 777, exitCode: -1, exited: false }; },
      async stop(name) { rec.stops.push(name); return { name, running: false, exitCode: 0, exited: true }; },
      state(name) {
        if (rec.starts.length <= 1 && daemonDead) return { name, running: false, pid: 777, exitCode: 1, exited: true };
        /* Per-generation stop view: a stop recorded against
         * an EARLIER spawn (the retry's teardown) must not
         * read as the current daemon having exited. */
        const stopped = rec.stops.length > stopsAtLastStart;
        return { name, running: !stopped, pid: 777, exitCode: stopped ? 0 : -1, exited: stopped };
      } };
    const sock = fakeSocket();
    const cap = captureLog();
    const mgr = makeMgr({ procManager: collisionProc, log: cap,
      dial: () => { if (rec.starts.length < 2) throw new Error('ECONNREFUSED'); return sock; },
      budgets: { attach: 30000, greet: 2000, retry: 25, promptGrace: 120, tailPoll: 25 } });
    const t0 = Date.now();
    await mgr.start({ name: 'm11', exe: mgr.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    const logFile1 = rec.starts[0].args[rec.starts[0].args.indexOf('--log-append') + 1];
    fs.appendFileSync(logFile1,
      'MANAGEMENT: Cannot bind TCP socket on 127.0.0.1:51111: Address already in use (WSAEADDRINUSE)\n');
    daemonDead = true;   // the daemon now reports exited, with the bind failure in its log
    ok(await until(() => rec.starts.length === 2, 5000),
      'OVPN 2057 M-11 port collision re-spawns the daemon exactly once');
    ok(rec.starts.length === 2 && rec.starts[0].args[4] !== rec.starts[1].args[4],
      'OVPN 2057 M-11 the retry uses a FRESH management port',
      JSON.stringify(rec.starts.map((s) => s.args[4])));
    ok(/port collision/.test(cap.text()), 'OVPN 2057 M-11 the collision is logged by name');
    ok(await driveToConnecting(mgr, sock, 'm11'), 'OVPN 2057 M-11 the retried start reaches connecting');
    ok(Date.now() - t0 < 10000, 'OVPN 2057 M-11 no silent attach-timeout burn (budget was 30000 ms)',
      String(Date.now() - t0));
    await mgr.stop('m11');
  }

  /* ---- L-1: no proc-manager — the refusal cleans up the
   * staged pw/log files instead of leaking them. ---- */
  {
    const dir = tmpDir();
    const mgr = makeMgr({ procManager: null, tempDir: dir });
    let err = '';
    try { await mgr.start({ name: 'l1', exe: mgr.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) }); }
    catch (e) { err = e.message; }
    ok(/no proc-manager/.test(err), 'OVPN 2057 L-1 the no-proc-manager refusal still throws', err);
    const residue = fs.readdirSync(dir).filter((n) => n.startsWith('ember-ovpn'));
    ok(residue.length === 0 && mgr.liveStagedFiles().length === 0,
      'OVPN 2057 L-1 staged pw/log files are cleaned up on the !proc throw path', residue.join(','));
  }

  /* ---- L-2: a failed unlink keeps the path tracked (and
   * logged); only a successful unlink clears it. ---- */
  {
    const cap = captureLog();
    const sock = fakeSocket();
    const mgr = makeMgr({ dial: () => sock, log: cap });
    await mgr.start({ name: 'l2', exe: mgr.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    ok(await driveToConnecting(mgr, sock, 'l2'), 'OVPN 2057 L-2 setup: session reaches connecting');
    const s = mgr.sessions.get('l2');
    const pw = s.pwFile;
    fs.unlinkSync(pw);
    fs.mkdirSync(pw);   // unlink() on a directory fails — the locked-file shape
    await mgr.stop('l2');
    ok(s.pwFile === pw && mgr.liveStagedFiles().includes(pw),
      'OVPN 2057 L-2 failed unlink keeps the pw path on the session and in the staged set');
    ok(/could not delete staged file/.test(cap.text()),
      'OVPN 2057 L-2 the failed unlink is logged', cap.text());
    ok(s.logFile === '' && !mgr.liveStagedFiles().some((p) => p.endsWith('.log')),
      'OVPN 2057 L-2 the successfully unlinked log path IS cleared');
    fs.rmdirSync(pw);
  }

  /* ---- L-3: a persistent daemon-log tail I/O error logs a
   * rate-limited line instead of dying silently. ---- */
  {
    const cap = captureLog();
    const sock = fakeSocket();
    const proc = fakeProc();
    const mgr = makeMgr({ dial: () => sock, log: cap, procManager: proc });
    await mgr.start({ name: 'l3', exe: mgr.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    ok(await driveToConnecting(mgr, sock, 'l3'), 'OVPN 2057 L-3 setup: session reaches connecting');
    const logFile = proc.rec.starts[0].args[proc.rec.starts[0].args.indexOf('--log-append') + 1];
    fs.unlinkSync(logFile);   // every poll now fails with ENOENT
    await sleep(450);         // ~18 polls at 25 ms
    const tailErrLines = cap.lines.filter((l) => l.includes('daemon log tail read failed'));
    ok(tailErrLines.length >= 1, 'OVPN 2057 L-3 persistent tail I/O error produces a log line');
    ok(tailErrLines.length <= 2, 'OVPN 2057 L-3 the tail error line is rate-limited (not one per poll)',
      String(tailErrLines.length));
    await mgr.stop('l3');
  }

  /* ---- L-19: at the moment secureFile pins the DACL, the
   * staging file holds NO secret content yet (create empty →
   * secure → write). ---- */
  {
    const atSecure = [];
    const inspectingProtector = {
      secureFile(p) { atSecure.push(fs.readFileSync(p, 'utf8')); return null; },
      secureDir() { return null; },
      verifyProtected() { return { known: true, protected: true }; } };
    const sock = fakeSocket();
    const mgr = makeMgr({ dial: () => sock, protector: inspectingProtector });
    await mgr.start({ name: 'l19', exe: mgr.corePaths.path('openvpn'), configPath: writeConf(GOOD_CONF) });
    ok(atSecure.length >= 2 && atSecure.every((c) => c === ''),
      'OVPN 2057 L-19 every staged file is EMPTY when its DACL is pinned (no secret under an inherited DACL)',
      JSON.stringify(atSecure.map((c) => c.length)));
    const s = mgr.sessions.get('l19');
    ok(/^[0-9a-f]{48}\n$/.test(fs.readFileSync(s.pwFile, 'utf8')),
      'OVPN 2057 L-19 the password still lands in the file after securing');
    await mgr.stop('l19');
  }

  await sleep(80);
  ok(unhandled.length === 0, 'OVPN 2057 no unhandled promise rejections across the suite', unhandled.join(' | '));

  console.log('--- repair2057-openvpn: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
