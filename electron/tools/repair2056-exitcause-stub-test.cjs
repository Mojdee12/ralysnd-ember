'use strict';
/* BUILD 2056 (WS-E2, E2c) — the exit-cause fidelity locks.
 * The owner's 2055 problem report showed [tun-xray] and [xray]
 * "[exit code -1]" lines after a CLEAN session teardown:
 * exitCode -1 is proc-manager's sentinel for "no numeric exit
 * status", and on Windows the host's own stop (stdin close →
 * grace → child.kill/TerminateProcess) closes with code=null +
 * a term signal — so a polite exit, a host stop, a host kill
 * after grace and an external signal death all collapsed into
 * the same bare "-1", and wireServiceEvents painted any
 * code !== 0 'Failed' while the controller still marked the
 * proc running: a clean stop could be painted/reported as a
 * failure. E2a/E2b fix the RECORD, not the stop path:
 *   A. proc-manager (fake children via the spawnImpl seam, the
 *      foundation2050 shape): the close handler captures the
 *      signal; stop paths mark hostStopped BEFORE touching the
 *      child; state + proc.exit event + service.log line gain
 *      cause 'exit' | 'host-stop' | 'signal'; exitCode keeps
 *      its numeric-or-(-1) meaning.
 *   B. the renderer (the REAL controllers.js, driven through
 *      the REAL wireServiceEvents subscription): host-stop
 *      pushes "[stopped by the host]" and NEVER paints Failed;
 *      signal pushes "[exit: terminated by signal <name>]" and
 *      paints as today; numeric exits are unchanged; a
 *      causeless event (older host) takes the numeric path.
 *   C. the WS-C problem class (both mirrored copies): a
 *      host-stop proc.exit line is NOT a problem line (it must
 *      not be swept into a report Problems block); a signal
 *      death IS.
 *   D. (round 2, L2) the Mozilla marking race: the renderer's
 *      proc.close-stdin pre-close in MozillaController.stop
 *      could exit the core before proc.stop's host mark
 *      landed. The verb has a NON-stop caller (feedConfig —
 *      the config-fed start flow), so the host handler must
 *      NOT mark on it (A(vii)); the fix is the renderer order
 *      — stop() issues no close-stdin before proc.stop, whose
 *      host path closes stdin itself after marking.
 * Plain node; the exit code is the gate. */
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');

const electronDir = path.join(__dirname, '..');
const hostDir = path.join(electronDir, 'host');
const rendererDir = path.join(electronDir, 'renderer');
const ctlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};

const { createCorePaths } = require(path.join(hostDir, 'core-paths'));
const { ProcManager } = require(path.join(hostDir, 'proc-manager'));
const hostLog = require(path.join(hostDir, 'host-log'));

/* ================= A. proc-manager exit causes ================= */
let nextPid = 4100;
function fakeChild() {
  const c = new EventEmitter();
  c.pid = nextPid++;
  c.stdout = new PassThrough();
  c.stderr = new PassThrough();
  c.stdin = new PassThrough();
  c.killCalls = 0;
  c.kill = () => { c.killCalls++; return true; };
  return c;
}

async function sectionProcManager() {
  console.log('A. proc-manager: cause in state + event + service.log line');
  const logLines = [];
  const events = [];
  let child = null;
  const pm = new ProcManager({
    corePaths: createCorePaths('/install/root'),
    log: { log: (l) => logLines.push(String(l)) },
    emit: (ev) => events.push(ev),
    spawnImpl: () => child,
  });
  const startFake = async (name) => {
    child = fakeChild();
    await pm.start({ name, exe: 'xray', args: [], stdin: true });
    return child;
  };
  const exitEv = (name) => events.filter((e) => e.event === 'proc.exit' && e.data.name === name).pop();
  const exitLogLine = (name) => logLines.filter((l) => l.includes('proc.exit name=' + name + ' ')).pop() || '';

  // (i) Host stop, child closed (null, 'SIGTERM') — the owner's
  // teardown shape: cause 'host-stop' everywhere, exitCode
  // keeps its -1 sentinel meaning.
  {
    const c = await startFake('xray');
    ok(pm.state('xray').cause === null, 'A: a running proc has no cause yet');
    const stopP = pm.stop('xray');           // marks hostStopped BEFORE the close lands
    c.emit('close', null, 'SIGTERM');
    const st = await stopP;
    ok(st.cause === 'host-stop' && pm.state('xray').cause === 'host-stop',
      'A(i): stop() + close(null, SIGTERM) ⇒ cause host-stop in the returned + stored state');
    ok(st.exitCode === -1, 'A(i): exitCode keeps its numeric-or-(-1) meaning (-1 sentinel, unchanged)');
    const ev = exitEv('xray');
    ok(ev && ev.data.cause === 'host-stop' && ev.data.code === -1 && ev.data.signal === 'SIGTERM',
      'A(i): the proc.exit event carries {code:-1, cause:host-stop, signal:SIGTERM}', JSON.stringify(ev && ev.data));
    ok(/cause=host-stop/.test(exitLogLine('xray')) && /signal=SIGTERM/.test(exitLogLine('xray')),
      'A(i): the service.log proc.exit line carries the cause + signal', exitLogLine('xray'));
  }

  // (ii) Host stop, child exits POLITELY (code 0 on stdin EOF):
  // still a host stop — the cause wins over the final code.
  {
    const c = await startFake('xray');
    const stopP = pm.stop('xray');
    c.emit('close', 0, null);
    const st = await stopP;
    ok(st.cause === 'host-stop' && st.exitCode === 0,
      'A(ii): stop() + close(0) ⇒ cause host-stop (regardless of the final code)');
    ok(exitEv('xray').data.cause === 'host-stop', 'A(ii): the event agrees');
  }

  // (iii) stopPID (the PID-guarded path) marks the record too.
  {
    const c = await startFake('tun-xray');
    const pid = pm.state('tun-xray').pid;
    const stopP = pm.stopPID('tun-xray', pid);
    c.emit('close', null, 'SIGKILL');
    const r = await stopP;
    ok(r.stopped === true && r.state.cause === 'host-stop',
      'A(iii): stopPID + close(null, SIGKILL) ⇒ cause host-stop');
  }

  // (iv) killAllSync (the quit settle) marks before it kills.
  {
    const c = await startFake('tun-xray');
    pm.killAllSync();
    ok(c.killCalls === 1, 'A(iv): killAllSync still kills the running child (stop path unchanged)');
    c.emit('close', null, 'SIGTERM');
    ok(pm.state('tun-xray').cause === 'host-stop',
      'A(iv): killAllSync + close(null, SIGTERM) ⇒ cause host-stop');
  }

  // (v) Unprompted signal death: nobody stopped it — cause
  // 'signal', the death stays distinguishable from a stop.
  {
    const c = await startFake('xray');
    c.emit('close', null, 'SIGTERM');
    const st = pm.state('xray');
    ok(st.cause === 'signal' && st.exitCode === -1,
      'A(v): unprompted close(null, SIGTERM) ⇒ cause signal, exitCode -1');
    const ev = exitEv('xray');
    ok(ev && ev.data.cause === 'signal' && ev.data.signal === 'SIGTERM',
      'A(v): the event carries cause signal + the signal name');
    ok(/cause=signal/.test(exitLogLine('xray')), 'A(v): the service.log line carries cause=signal');
  }

  // (vii) BUILD 2056 (adversarial round 2, L2): the
  // close-stdin verb ALONE does not brand an exit a host
  // stop. The verb has a NON-stop caller — the renderer's
  // feedConfig closes a just-started proc's stdin as the
  // config-fed START flow — so marking hostStopped in the
  // host's closeStdin handler (the first L2 shape considered)
  // would brand every config-fed proc's later genuine death
  // a host stop. The mark stays exclusive to the stop paths
  // (stop / stopPID / killAllSync, cases i/iii/iv); the
  // Mozilla marking race is closed renderer-side instead
  // (section D): MozillaController.stop no longer pre-closes
  // stdin before proc.stop, whose host path closes stdin
  // itself AFTER marking.
  {
    const c = await startFake('xray');
    await pm.closeStdin('xray');               // the feedConfig shape: start-path, no stop
    c.emit('close', null, 'SIGTERM');
    const st = pm.state('xray');
    ok(st.cause === 'signal',
      'A(vii): closeStdin alone + close(null, SIGTERM) ⇒ cause signal, NOT host-stop (the verb has start-path callers — feedConfig)');
    ok(exitEv('xray').data.cause === 'signal', 'A(vii): the event agrees');
  }

  // (vi) Numeric exits: cause 'exit', code verbatim (0 and ≠0).
  {
    const c = await startFake('xray');
    c.emit('close', 0, null);
    ok(pm.state('xray').cause === 'exit' && pm.state('xray').exitCode === 0,
      'A(vi): close(0) ⇒ cause exit, code 0');
    const c2 = await startFake('xray');
    c2.emit('close', 3, null);
    const ev = exitEv('xray');
    ok(pm.state('xray').cause === 'exit' && pm.state('xray').exitCode === 3 &&
       ev.data.cause === 'exit' && ev.data.code === 3 && ev.data.signal === null,
      'A(vi): close(3) ⇒ cause exit, code 3, signal null');
    ok(/cause=exit/.test(exitLogLine('xray')), 'A(vi): the service.log line carries cause=exit');
  }
}

/* ================= B. the renderer handler ================= */
/* BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * renderer drives the REAL HTTP API server (shared
 * http-stub-host.cjs); proc events travel the REAL push path
 * via a controllable WebSocket fake. Section D records verbs
 * at the hostCall seam instead of monkey-patching a bridge. */
const { startStubHost } = require('./http-stub-host.cjs');
let svc = null; // the controllers' svc, assigned once the host is up
let wsInstance = null;
const DCalls = []; // section D verb log, fed by the hostCall wrapper
const powerCalls = []; // section D core power calls, fed by the dashboard fake
async function startHost() {
  await startStubHost({
    hostCall: async (method, params) => { DCalls.push(method); return svcStub(method, params); },
    meta: async () => ({ userData: 'C:\\ud' }),
    storeGet: async (k) => (storeStub.has(k) ? storeStub.get(k) : null),
    storeSet: async (k, v) => { storeStub.set(k, v); },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    fetchText: async () => ({ ok: true, text: 'x' }),
    /* BUILD 2060 (section D): the stop's power-off is a typed
     * route, not a hostCall verb — record it through the
     * dashboard fake so the D leg can see setPower(false). */
    mozillaDashboard: async (opts) => {
      if (opts.path === '/api/power') powerCalls.push(opts.body);
      return { status: 200, json: {} };
    },
  });
  class CtlWS {
    constructor(url) { this.url = url; this.readyState = 1; this.onopen = null; this.onmessage = null; this.onclose = null; this.onerror = null; wsInstance = this; }
    send() {} close() {} addEventListener() {} removeEventListener() {}
  }
  CtlWS.CONNECTING = 0; CtlWS.OPEN = 1; CtlWS.CLOSING = 2; CtlWS.CLOSED = 3;
  global.WebSocket = CtlWS;
}
const firePush = (event, data) => { wsInstance.onmessage({ data: JSON.stringify({ v: 1, event, data }) }); };
async function svcStub() { return { ok: true }; }
const storeStub = new Map();
global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: {},
};
/* BUILD 2060: the adapter needs window.MozillaArmanController —
 * load the arman module first (the sandboxed load the contract
 * suite uses), before controllers.js is eval'd. */
{ const armanMod = { exports: {} };
  new Function('module', 'exports', 'window', fs.readFileSync(path.join(rendererDir, 'mozilla-arman-controller.js'), 'utf8'))(armanMod, armanMod.exports, global.window);
  global.window.MozillaArmanController = armanMod.exports.MozillaArmanController; }
eval(ctlSrc);
const EC = global.window.EmberControllers;

function sectionRenderer() {
  console.log('B. wireServiceEvents: cause rendering + painting');
  ok(!!EC && typeof EC.wireServiceEvents === 'function', 'harness: controllers loaded');
  EC.wireServiceEvents();
  ok(!!wsInstance && typeof wsInstance.onmessage === 'function', 'harness: the event subscription is wired');
  const v2 = EC.controllers.v2ray;
  const xrayLines = () => EC.logs.lines('xray').map((e) => e.line);
  const xrayProblems = () => EC.logs.problemLines('xray').map((e) => e.line);
  const armV2ray = () => { v2.running = true; EC.engineState.set('v2ray', 'Connected'); };

  // (i) Host stop: the named stopped line, NO "[exit code -1]",
  // NO Failed paint, and the line is not problem-class.
  armV2ray();
  firePush('proc.exit', { name: 'xray', code: -1, cause: 'host-stop', signal: 'SIGTERM' });
  ok(xrayLines().includes('[stopped by the host]'),
    'B(i): a host-stop exit pushes "[stopped by the host]"');
  ok(!xrayLines().includes('[exit code -1]'),
    'B(i): a host-stop exit does NOT push "[exit code -1]"');
  ok(EC.engineState.get('v2ray') === 'Idle',
    'B(i): a host stop NEVER paints Failed (Idle, as a stop)', EC.engineState.get('v2ray'));
  ok(v2.running === false, 'B(i): the controller running flag still clears');
  ok(!xrayProblems().includes('[stopped by the host]'),
    'B(i): the stopped line is NOT retained as a problem line (no Problems-block sweep)');

  // (ii) Signal death: names the signal, paints Failed as
  // today, and IS problem-class.
  armV2ray();
  firePush('proc.exit', { name: 'xray', code: -1, cause: 'signal', signal: 'SIGTERM' });
  ok(xrayLines().includes('[exit: terminated by signal SIGTERM]'),
    'B(ii): a signal death pushes "[exit: terminated by signal SIGTERM]"');
  ok(EC.engineState.get('v2ray') === 'Failed',
    'B(ii): a signal death paints Failed, as today', EC.engineState.get('v2ray'));
  ok(xrayProblems().includes('[exit: terminated by signal SIGTERM]'),
    'B(ii): the signal line IS retained as a problem line');

  // (iii) Numeric exits render + paint exactly as before.
  armV2ray();
  firePush('proc.exit', { name: 'xray', code: 0, cause: 'exit', signal: null });
  ok(xrayLines().includes('[exit code 0]') && EC.engineState.get('v2ray') === 'Idle',
    'B(iii): close(0) renders "[exit code 0]" and paints Idle');
  armV2ray();
  firePush('proc.exit', { name: 'xray', code: 3, cause: 'exit', signal: null });
  ok(xrayLines().includes('[exit code 3]') && EC.engineState.get('v2ray') === 'Failed',
    'B(iii): close(3) renders "[exit code 3]" and paints Failed');

  // (iv) A causeless event (an older host) takes the numeric
  // path unchanged — "[exit code -1]" + Failed, as 2055 did.
  armV2ray();
  firePush('proc.exit', { name: 'xray', code: -1 });
  ok(xrayLines().filter((l) => l === '[exit code -1]').length === 1 &&
     EC.engineState.get('v2ray') === 'Failed',
    'B(iv): a causeless code -1 renders "[exit code -1]" and paints Failed (pre-2056 behaviour)');

  // (v) lanternd: a host stop clears the daemon flag without a
  // Failed paint; a real death still paints Failed (2048).
  const lant = EC.controllers.lantern;
  lant.daemonRunning = true;
  EC.engineState.set('lantern', 'Connected');
  firePush('proc.exit', { name: 'lanternd', code: -1, cause: 'host-stop', signal: 'SIGTERM' });
  ok(lant.daemonRunning === false && EC.engineState.get('lantern') === 'Connected',
    'B(v): a lanternd host stop clears daemonRunning and does NOT paint Failed');
  lant.daemonRunning = true;
  firePush('proc.exit', { name: 'lanternd', code: 1, cause: 'exit', signal: null });
  ok(lant.daemonRunning === false && EC.engineState.get('lantern') === 'Failed',
    'B(v): a lanternd death still paints Failed (2048 behaviour kept)');
}

/* ================= C. the problem-class carve-out ================= */
function sectionProblemClass() {
  console.log('C. WS-C problem class: host-stop out, signal in (both mirrors)');
  const hostStopLine = '2026-12-05T00:00:00.000Z ember-service: proc.exit name=tun-xray exe=C:\\core\\xray\\xray.exe code=-1 cause=host-stop signal=SIGTERM lastError="" lastLine=""';
  const signalLine = '2026-12-05T00:01:00.000Z ember-service: proc.exit name=xray exe=C:\\core\\xray\\xray.exe code=-1 cause=signal signal=SIGTERM lastError="" lastLine=""';
  const numericLine = '2026-12-05T00:02:00.000Z ember-service: proc.exit name=xray exe=C:\\core\\xray\\xray.exe code=1 cause=exit lastError="" lastLine=""';
  for (const [label, fn] of [['host-log', hostLog.isProblemLogLine], ['renderer', EC.isProblemLogLine]]) {
    ok(fn(hostStopLine) === false, 'C: ' + label + ' — a cause=host-stop proc.exit line is NOT problem-class');
    ok(fn(signalLine) === true, 'C: ' + label + ' — a cause=signal proc.exit line IS problem-class');
    ok(fn(numericLine) === true, 'C: ' + label + ' — a numeric proc.exit line stays problem-class');
  }
  // The host split (the report's service.log section builder):
  // the host-stop line lands in recent only; the deaths land
  // in problems.
  const split = hostLog.splitLogLines([hostStopLine, signalLine, numericLine], 300, 200, 10);
  ok(!split.problems.includes(hostStopLine) && split.recent.includes(hostStopLine),
    'C: splitLogLines files the host-stop line under recent, not problems');
  ok(split.problems.includes(signalLine) && split.problems.includes(numericLine),
    'C: splitLogLines files the signal + numeric exits under problems');
  // The renderer's pushed lines classify the same way.
  ok(EC.isProblemLogLine('[stopped by the host]') === false,
    'C: renderer — "[stopped by the host]" is not problem-class');
  ok(EC.isProblemLogLine('[exit: terminated by signal SIGTERM]') === true,
    'C: renderer — the signal line is problem-class');
}

/* ================= D. L2: the Mozilla stop order (round 2) =================
 * MozillaController.stop() used to issue proc.close-stdin
 * BEFORE super.stop() → proc.stop: a core exiting on that
 * pre-close landed before the host's _stopRec could mark the
 * record hostStopped, and wireServiceEvents painted 'Failed'
 * for a user stop. The fix is renderer-side (section A(vii)
 * records why the host handler cannot mark on the verb):
 * stop() now goes straight to super.stop(), and proc.stop's
 * host path closes stdin itself after marking. This section
 * drives the REAL MozillaController.stop() over a recording
 * bridge and locks the verb order; it also drives the real
 * feedConfig to prove the verb's start-path caller exists. */
async function sectionMozillaStopOrder() {
  console.log('D. L2: MozillaController.stop verb order (renderer-side fix)');
  /* BUILD 2059: verbs are recorded at the hostCall seam
   * (DCalls, fed by startHost's wrapper) — no bridge to patch. */
  const calls = DCalls;
  try {
    DCalls.length = 0; powerCalls.length = 0;
    const moz = EC.controllers.mozilla;
    /* BUILD 2060 (D-I4): the old stop killed the core process
     * (proc.stop). The new stop powers the core OFF and stops
     * TUN — the core process STAYS RUNNING across disconnects
     * (arman semantics; quit stops it). A never-started
     * controller correctly no-ops, so arm a live session
     * first (running + TUN raised + the inner built). */
    moz.running = true; moz.tunRaised = true; moz._arman();
    await moz.stop();
    ok(calls.includes('tun.stop') && !calls.includes('proc.stop') &&
       powerCalls.length >= 1 && powerCalls[0].on === false &&
       EC.engineState.get('mozilla') === 'Idle',
      'D: MozillaController.stop powers the core OFF (setPower false) + stops TUN — the core process stays running (no proc.stop)', JSON.stringify(calls) + ' power=' + JSON.stringify(powerCalls));
    ok(!calls.includes('proc.close-stdin'),
      'D: MozillaController.stop issues NO proc.close-stdin before proc.stop (no unmarked exit window)',
      JSON.stringify(calls));
    calls.length = 0;
    await EC.feedConfig('xray', 'one config line');
    ok(calls.includes('proc.write') && calls.includes('proc.close-stdin'),
      'D: feedConfig still closes stdin as the config-fed START flow — the verb\u2019s non-stop caller, on record',
      JSON.stringify(calls));
  } finally {
    DCalls.length = 0;
  }
}

(async () => {
  try {
    await sectionProcManager();
    await startHost();
    svc = EC.svc;
    sectionRenderer();
    sectionProblemClass();
    await sectionMozillaStopOrder();
  } catch (e) {
    fails++;
    console.log('FAIL suite crashed :: ' + ((e && e.stack) || e));
  }
  console.log('repair2056-exitcause: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})();
