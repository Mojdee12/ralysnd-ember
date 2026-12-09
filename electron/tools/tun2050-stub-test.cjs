'use strict';
/* BUILD 2050 — Workstream B stub locks: tun-manager (R-13).
 * The proc-manager is a scripted fake (records spawns, feeds
 * lines through the REAL registered line hook, scripts proc
 * states and stopPID verdicts); the adapter-counter read is a
 * fixture in the GetIfEntry2 result shape ({up=OutOctets,
 * down=InOctets, ok}) — the live Windows read is a tier-(b)
 * proof, named in the workstream record. Exit code is the
 * gate. */
const path = require('path');
const hostDir = path.join(__dirname, '..', 'host');
const { TunManager, bridgeFailureMessage } = require(path.join(hostDir, 'tun-manager'));

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};

function fakeProc() {
  const f = {
    spawns: [], hooks: [], states: new Map(), stopPIDCalls: [],
    stopPIDVerdict: true, stopPIDHook: null,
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
      if (f.stopPIDHook) await f.stopPIDHook(name, pid);
      const rec = f.states.get(name);
      if (!rec || rec.pid !== pid) return { state: rec || { name, running: false, exitCode: -1, exited: false }, stopped: false };
      if (!f.stopPIDVerdict) return { state: Object.assign({}, rec), stopped: false };
      rec.running = false; rec.exited = true; rec.exitCode = 0;
      return { state: Object.assign({}, rec), stopped: true };
    },
    /* Feed a line exactly as proc-manager's pump would. */
    line(name, stream, line) { for (const h of f.hooks) h(name, stream, line); },
    /* Simulate the bridge dying on its own. */
    die(name, code, lastErrorLine) {
      const rec = f.states.get(name);
      if (rec) { rec.running = false; rec.exited = true; rec.exitCode = code; if (lastErrorLine) rec.lastErrorLine = lastErrorLine; }
    },
  };
  return f;
}
function makeMgr(proc, counters) {
  const logs = [], events = [];
  const mgr = new TunManager({ proc,
    log: { log: (l) => logs.push(l) },
    emit: (ev) => events.push(ev),
    adapterBytes: counters || (() => ({ up: 0, down: 0, ok: false })),
    now: () => 1700000000000 });
  return { mgr, logs, events };
}

async function main() {
  /* ---- validation: bad name / bad port refused before spawn ---- */
  {
    const proc = fakeProc();
    const { mgr } = makeMgr(proc);
    let e1 = ''; try { await mgr.start({ name: 'Bad Name!', socksPort: 10808 }); } catch (e) { e1 = e.message; }
    ok(/bad session name/.test(e1), 'TUN bad session name refused', e1);
    let e2 = ''; try { await mgr.start({ name: 'xray', socksPort: 0 }); } catch (e) { e2 = e.message; }
    ok(/bad socks port/.test(e2), 'TUN bad socks port refused', e2);
    ok(proc.spawns.length === 0, 'TUN refusals spawned nothing');
  }

  /* ---- spawn shape: proc tun-<name>, -proxy, one -skip per skip, stdin held ---- */
  {
    const proc = fakeProc();
    const { mgr, events } = makeMgr(proc);
    const st = await mgr.start({ name: 'xray', socksPort: 10808, skip: ['xray.exe', 'ciadpi.exe'] });
    ok(st.state === 'starting' && st.name === 'xray', 'TUN start installs a starting session');
    const sp = proc.spawns[0];
    ok(sp.name === 'tun-xray', 'TUN bridge proc is named tun-<name>');
    ok(sp.stdin === true, 'TUN bridge stdin is held');
    ok(JSON.stringify(sp.args) === JSON.stringify(['-proxy', '127.0.0.1:10808', '-skip', 'xray.exe', '-skip', 'ciadpi.exe']),
      'TUN bridge argv is -proxy + one -skip per skip', JSON.stringify(sp.args));
    ok(sp.exe === 'tunBridge', 'TUN bridge exe defaults to the core-paths tunBridge key');
    const ev = events.find((e) => e.event === 'tun.state');
    ok(!!ev && ev.v === 1 && ev.data.state === 'starting', 'TUN start publishes tun.state (v1 payload)');

    /* held: a second start is refused with the owner's name */
    let e3 = ''; try { await mgr.start({ name: 'lantern', socksPort: 10810 }); } catch (e) { e3 = e.message; }
    ok(e3 === 'the TUN is already held by xray', 'TUN second start refused, naming the holder', e3);
    ok(proc.spawns.length === 1, 'TUN refused start spawned no second bridge');
  }

  /* ---- UP: adapter + index parsed; counters are deltas from the UP baseline ---- */
  {
    const proc = fakeProc();
    let live = { up: 5000, down: 9000, ok: true };
    const { mgr } = makeMgr(proc, () => live);
    await mgr.start({ name: 'xray', socksPort: 10808 });
    proc.line('tun-xray', 'stdout', 'UP EmberTun index=7 luid=99 proxy=127.0.0.1:10808 service=1 protocol=2');
    let st = mgr.state();
    ok(st.state === 'up' && st.adapter === 'EmberTun', 'TUN UP line raises the session with its adapter');
    ok(st.counters === true && st.up === 0 && st.down === 0, 'TUN counters at UP are the zero baseline');
    live = { up: 6500, down: 14000, ok: true };
    st = mgr.state();
    ok(st.up === 1500 && st.down === 5000, 'TUN counters are deltas from the UP baseline (GetIfEntry2 shape)',
      'up=' + st.up + ' down=' + st.down);
    /* a counters read failure degrades to counters:false, never a state change */
    const proc2 = fakeProc();
    const m2 = makeMgr(proc2, () => ({ up: 0, down: 0, ok: false }));
    await m2.mgr.start({ name: 'xray', socksPort: 10808 });
    proc2.line('tun-xray', 'stdout', 'UP EmberTun index=7');
    const st2 = m2.mgr.state();
    ok(st2.state === 'up' && st2.counters === false && st2.up === 0, 'TUN failed counter read leaves counters false');
  }

  /* ---- ERROR then stderr chatter: the ERROR line is never overwritten (L3) ---- */
  {
    const proc = fakeProc();
    const { mgr } = makeMgr(proc);
    await mgr.start({ name: 'mozilla', socksPort: 10810 });
    proc.line('tun-mozilla', 'stdout', 'ERROR service-missing the TUN service is not installed');
    proc.line('tun-mozilla', 'stderr', 'ember-tun-bridge: hello ok stage chatter');
    let st = mgr.state();
    ok(st.state === 'failed' && st.message === 'service-missing the TUN service is not installed',
      'TUN ERROR line sets failed with its message', st.message);
    ok(st.lastError === 'service-missing the TUN service is not installed', 'TUN lastError is the ERROR text');
    proc.die('tun-mozilla', 1);
    st = mgr.state();
    ok(st.state === 'failed' && st.exitCode === 1, 'TUN failed session records the bridge exit code');
    ok(st.message === 'the TUN bridge exited (code 1): service-missing the TUN service is not installed',
      'TUN failure message prefers the ERROR line over later stderr chatter', st.message);
    /* Go state() reconciliation assigns lastErrorLine — the
     * FULL recorded ERROR line — over the trimmed onLine
     * value; the port keeps that shape exactly. */
    ok(st.lastError === 'ERROR service-missing the TUN service is not installed',
      'TUN lastError after reconciliation is the recorded ERROR line (tun.go shape)', st.lastError);
  }

  /* ---- DOWN line + exit reconciliation of a live session ---- */
  {
    const proc = fakeProc();
    const { mgr } = makeMgr(proc);
    await mgr.start({ name: 'lantern', socksPort: 10810 });
    proc.line('tun-lantern', 'stdout', 'UP EmberTun index=3');
    proc.line('tun-lantern', 'stdout', 'DOWN closed');
    let st = mgr.state();
    ok(st.state === 'down' && st.message === 'closed', 'TUN DOWN line drops the session with its reason');
    /* a bridge that dies on its own while "up" reconciles to down */
    const proc2 = fakeProc();
    const m2 = makeMgr(proc2);
    await m2.mgr.start({ name: 'lantern', socksPort: 10810 });
    proc2.line('tun-lantern', 'stdout', 'UP EmberTun index=3');
    proc2.line('tun-lantern', 'stderr', 'session routed: adapter="EmberTun"');
    proc2.die('tun-lantern', 2);
    st = m2.mgr.state();
    ok(st.state === 'down' && st.exitCode === 2, 'TUN dead bridge reconciles up -> down with its exit code');
    ok(st.message === 'the TUN bridge exited (code 2): session routed: adapter="EmberTun"',
      'TUN reconciled message falls back to the last stderr line', st.message);
  }

  /* ---- lines for another session's proc are ignored ---- */
  {
    const proc = fakeProc();
    const { mgr } = makeMgr(proc);
    await mgr.start({ name: 'xray', socksPort: 10808 });
    proc.line('tun-other', 'stdout', 'UP Nope index=1');
    proc.line('mozilla', 'stdout', 'ERROR bogus');
    ok(mgr.state().state === 'starting', 'TUN lines from other procs never touch the session');
  }

  /* ---- stop: happy path resets to idle; stop of idle is a no-op ---- */
  {
    const proc = fakeProc();
    const { mgr, events } = makeMgr(proc);
    await mgr.start({ name: 'xray', socksPort: 10808 });
    proc.line('tun-xray', 'stdout', 'UP EmberTun index=7');
    const st = await mgr.stop();
    ok(st.state === 'idle', 'TUN stop resets the session to idle');
    ok(proc.stopPIDCalls.length === 1 && proc.stopPIDCalls[0].pid === 4242,
      'TUN stop is PID-guarded with the captured pid');
    ok(events.some((e) => e.event === 'tun.state' && e.data.state === 'idle'), 'TUN stop publishes tun.state idle');
    const again = await mgr.stop();
    ok(again.state === 'idle' && proc.stopPIDCalls.length === 1, 'TUN stop of an idle session is a no-op');
  }

  /* ---- stop acts on a DOWN session too (2045 L-1: the bridge may still be alive) ---- */
  {
    const proc = fakeProc();
    const { mgr } = makeMgr(proc);
    await mgr.start({ name: 'xray', socksPort: 10808 });
    proc.line('tun-xray', 'stdout', 'DOWN closed');
    await mgr.stop();
    ok(proc.stopPIDCalls.length === 1, 'TUN stop still stops a DOWN session\u2019s bridge');
    ok(mgr.state().state === 'idle', 'TUN DOWN session stop ends idle');
  }

  /* ---- H-3: a session installed DURING the stop is left untouched ---- */
  {
    const proc = fakeProc();
    const { mgr } = makeMgr(proc);
    await mgr.start({ name: 'xray', socksPort: 10808 });
    proc.line('tun-xray', 'stdout', 'UP EmberTun index=7');
    /* The stop captures gen+pid; while stopPID is in flight a
     * NEW session lands under a different proc name (start is
     * refused while held, so simulate the post-stop install by
     * bumping the generation the way a landed start would). */
    proc.stopPIDHook = async () => { mgr.gen++; mgr.procName = 'tun-new'; mgr.cur = { name: 'new', state: 'starting', exitCode: -1, up: 0, down: 0, counters: false }; };
    const st = await mgr.stop();
    ok(st.name === 'new' && st.state === 'starting', 'TUN stop superseded mid-flight leaves the new session\u2019s state untouched');
  }
  /* ---- H-3: stopPID reporting a changed pid leaves the session alone ---- */
  {
    const proc = fakeProc();
    const { mgr } = makeMgr(proc);
    await mgr.start({ name: 'xray', socksPort: 10808 });
    proc.states.get('tun-xray').pid = 9999;   // record replaced under us
    proc.stopPIDVerdict = false;
    const st = await mgr.stop();
    ok(st.state === 'starting', 'TUN stop with a superseded pid does not reset the session');
  }

  /* ---- tun.state payload shape (R-33 fixture) ---- */
  {
    const proc = fakeProc();
    const { mgr, events } = makeMgr(proc, () => ({ up: 100, down: 200, ok: true }));
    await mgr.start({ name: 'xray', socksPort: 10808 });
    proc.line('tun-xray', 'stdout', 'UP EmberTun index=7');
    const ev = events[events.length - 1];
    ok(ev.event === 'tun.state' && ev.v === 1, 'TUN payload envelope is {v:1, event:tun.state}');
    ok(JSON.stringify(Object.keys(ev.data).sort()) ===
       JSON.stringify(['adapter', 'counters', 'down', 'exitCode', 'lastError', 'message', 'name', 'sinceMs', 'state', 'up']),
      'TUN payload carries exactly the Go publish fields', JSON.stringify(Object.keys(ev.data)));
    ok(ev.data.counters === true && ev.data.up === 0 && ev.data.down === 0, 'TUN payload counters ride the state read');
  }

  /* ---- bridgeFailureMessage composition ---- */
  ok(bridgeFailureMessage({ exitCode: 3, lastErrorLine: 'boom' }, '') === 'the TUN bridge exited (code 3): boom',
    'TUN failure message composes code + detail');
  ok(bridgeFailureMessage({ exitCode: 3 }, 'preferred') === 'the TUN bridge exited (code 3): preferred',
    'TUN failure message prefers the recorded ERROR line');
  ok(bridgeFailureMessage({ exitCode: 0 }, '') === 'the TUN bridge exited (code 0)',
    'TUN failure message without detail is code-only');

  console.log('--- tun2050: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
