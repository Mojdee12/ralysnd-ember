'use strict';
/* BUILD 2063 worker W-B — per-subscription ping regression locks.
 *
 * STRICTC-1: PING at boot (persisted store, no Update this session)
 *   measures the displayed profiles; zero profiles = honest note,
 *   never a silent no-op.
 * P-1: bounded-concurrency pool (default 16, clamp 1..32) over
 *   reusable slots, 1 s TCP pre-filter, no 50-cap (a 1,247-profile
 *   DarkPX-size subscription measured in one pass), instant Stop
 *   (host kills the run's children; cancelled profiles are not
 *   marked failed; queued profiles never start), orphan safety
 *   (SIGKILL escalation; no active ping children after cancel).
 * NEW-4: requestStop has a UI caller (Stop button in paintV2raySubs).
 *
 * Run: node electron/tools/build2063-wb-stub-test.cjs
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; failures.push(name); console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
function src(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

function loadProfiles() {
  const sandbox = {
    console, URL, URLSearchParams, TextDecoder, TextEncoder,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src('renderer/profiles.js'), sandbox, { filename: 'profiles.js' });
  return sandbox.EmberProfiles;
}
const P = loadProfiles();

function loadSubs(stub) {
  const sandbox = {
    console, URL, URLSearchParams, TextDecoder, TextEncoder,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'base64').toString('binary'),
    setTimeout, clearTimeout,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    __emberSettings: {},
    navigator: {},
    document: { createElement: () => ({ select: () => {} }), body: { appendChild: () => {}, removeChild: () => {} }, execCommand: () => true },
  };
  sandbox.window = sandbox;
  sandbox.EmberProfiles = P;
  sandbox.EmberControllers = stub;
  sandbox.performance = { now: () => Date.now() };
  vm.createContext(sandbox);
  vm.runInContext(src('renderer/v2ray-subs.js'), sandbox, { filename: 'v2ray-subs.js' });
  return sandbox.EmberV2raySubs;
}

function cloneProfile(i, subId, group) {
  const base = P.parseLink('vless://11111111-2222-3333-4444-555555555555@de1.example.net:443?encryption=none&security=tls&sni=example.com&type=tcp#Base');
  const p = JSON.parse(JSON.stringify(base));
  p.id = 'p-' + i;
  p.name = 'Server ' + i;
  p.address = 'srv' + i + '.example.net';
  p.port = 10000 + i;
  p.subId = subId;
  p.group = group;
  p.lastPingMs = null;
  p.ping = null;
  return p;
}

/* ---------- source pins ---------- */
const subsSrc = src('renderer/v2ray-subs.js');
const appSrc = src('renderer/app.js');
check('P-1 no 50-cap / 5-min budget remains', !/PING_CAP|PING_BUDGET_MS/.test(subsSrc));
check('P-1 concurrency default 16, clamp 1..32', /PING_CONCURRENCY_DEFAULT = 16/.test(subsSrc) && /PING_CONCURRENCY_MAX = 32/.test(subsSrc));
check('P-1 TCP pre-filter is 1 s', /TCP_PREFILTER_TIMEOUT_MS = 1000/.test(subsSrc));
check('P-1 no Ping All / Test All in the subs module (owner law)', !/ping all|test all/i.test(subsSrc));
check('STRICTC-1 app hydrates members from the store on paint', /hydrateFromStore\(persistedProfiles, persistedSubs\)/.test(appSrc));
check('NEW-4 Stop button wired to requestStop', /data-substop/.test(appSrc) && /S\.requestStop\(\)/.test(appSrc));
check('NEW-4 Stop uses the win-fresh btn-red shape with progress', /btn btn-red" data-substop/.test(appSrc) && /Stop \\u00b7 ' \+ pingSt\.done/.test(appSrc));

(async () => {
  /* ---------- STRICTC-1: boot state, no Update ---------- */
  {
    const calls = [];
    const stub = {
      async svc(method, params) {
        calls.push({ method, params });
        if (method === 'v2ray.pingProfile') return { ms: 77, status: 204 };
        if (method.startsWith('proc.')) return null;
        throw new Error('Unknown service method: ' + method);
      },
      async apiPost(pathName, body) {
        calls.push({ apiPost: pathName, body });
        if (pathName === '/api/net/tcp-ping') return { ok: true, ms: 5 };
        throw new Error('Ember host error for ' + pathName + ' (HTTP 404)');
      },
    };
    const S = loadSubs(stub);
    // Seeded store exactly like a boot: persisted profiles + records,
    // members empty, NO updateSubscription call.
    const storeProfiles = [cloneProfile(1, 'builtin-darkpx', 'DarkPX'), cloneProfile(2, 'builtin-darkpx', 'DarkPX')];
    storeProfiles[0].ping = 123; // persisted measurement, no lastPingMs
    const hydrated = S.hydrateFromStore(storeProfiles, [{ id: 'builtin-darkpx', name: 'DarkPX', updatedAt: 1700000000000 }]);
    check('STRICTC-1 hydration adopts persisted profiles', hydrated === 2, 'hydrated ' + hydrated);
    const groups = S.subscriptionGroups();
    const dark = groups.find(g => g.id === 'builtin-darkpx');
    check('STRICTC-1 card shows persisted count + updatedAt + ms', dark.count === 2 && dark.updatedAt === 1700000000000 && dark.profiles[0].ms === 123,
      JSON.stringify({ count: dark.count, updatedAt: dark.updatedAt, ms: dark.profiles[0].ms }));
    const ping = await S.pingSubscription('builtin-darkpx');
    check('STRICTC-1 boot PING really measures (not a silent no-op)', ping.measured === 2 && ping.failed === 0 && ping.best.ms === 77,
      JSON.stringify({ measured: ping.measured, failed: ping.failed }));
    check('STRICTC-1 results land on the store copies', storeProfiles.every(p => p.lastPingMs === 77 && p.ping === 77));
    // Zero-profile subscription: honest note, never silence.
    const empty = await S.pingSubscription('builtin-ermao');
    check('STRICTC-1 zero profiles returns an honest note', empty.empty === true && /no servers yet/.test(empty.note) && /Update/.test(empty.note), empty.note);
    // Live members win over a later hydration attempt.
    const again = S.hydrateFromStore([cloneProfile(9, 'builtin-darkpx', 'DarkPX')], []);
    check('STRICTC-1 live members are not clobbered by hydration', again === 0 && S.profilesOf('builtin-darkpx').length === 2);
  }

  /* ---------- P-1: full DarkPX-size pass, bounded concurrency ---------- */
  {
    let inFlight = 0, maxInFlight = 0;
    const ports = new Set(), runIds = new Set();
    const stub = {
      async svc(method, params) {
        if (method === 'v2ray.pingProfile') {
          inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
          ports.add(params.socksPort); runIds.add(params.runId);
          await new Promise(r => setTimeout(r, 3));
          inFlight--;
          return { ms: 40 + (params.socksPort % 7), status: 204 };
        }
        if (method.startsWith('proc.')) return null;
        throw new Error('Unknown service method: ' + method);
      },
      async apiPost(pathName) {
        if (pathName === '/api/net/tcp-ping') return { ok: true, ms: 5 };
        throw new Error('Ember host error for ' + pathName + ' (HTTP 404)');
      },
    };
    const S = loadSubs(stub);
    const N = 1247;
    const profiles = [];
    for (let i = 0; i < N; i++) profiles.push(cloneProfile(i, 'builtin-darkpx', 'DarkPX'));
    S.hydrateFromStore(profiles, [{ id: 'builtin-darkpx', name: 'DarkPX', updatedAt: 1 }]);
    const started = Date.now();
    let progressEvents = 0, lastDone = 0;
    const ping = await S.pingSubscription('builtin-darkpx', (m) => { progressEvents++; lastDone = m.done; });
    const wallMs = Date.now() - started;
    check('P-1 full 1,247-profile subscription measured in one pass (no cap)', ping.measured === N && ping.failed === 0 && ping.total === N && ping.capped === false,
      JSON.stringify({ measured: ping.measured, failed: ping.failed, total: ping.total }));
    /* This stub host has no batch verb, so the renderer fallback pool
     * runs: effective concurrency 5 (Chromium 6-connections-per-host
     * cap, one lane reserved for Stop). The host batch pool's 16 is
     * proven in the HOST BATCH section + the real-renderer probe. */
    check('P-1 fallback concurrency bounded (5, Stop lane reserved) and parallel', maxInFlight <= 5 && maxInFlight > 2, 'maxInFlight ' + maxInFlight);
    check('P-1 slots reuse a bounded port set (<=5 distinct in fallback)', ports.size <= 5, 'ports ' + ports.size);
    check('P-1 one runId for the whole batch', runIds.size === 1 && [...runIds][0].startsWith('ping-'));
    check('P-1 progress reported per settled profile', progressEvents === N && lastDone === N);
    console.log('INFO P-1 1,247 stub measurements wall ' + wallMs + ' ms, maxInFlight ' + maxInFlight);
    // Concurrency clamp: absurd request clamps to 32, default 16.
    check('P-1 concurrency clamps to 32', S.pingConcurrency({ concurrency: 999 }) === 32);
    check('P-1 concurrency defaults to 16', S.pingConcurrency({}) === 16 && S.pingConcurrency({ concurrency: 1 }) === 1);
    check('P-1 pingState idle after run', S.pingState().running === false && S.pingInFlight() === null);
  }

  /* ---------- P-1: TCP pre-filter ---------- */
  {
    const pinged = [];
    const stub = {
      async svc(method, params) {
        if (method === 'v2ray.pingProfile') { pinged.push(params.socksPort); return { ms: 55, status: 204 }; }
        if (method.startsWith('proc.')) return null;
        throw new Error('Unknown service method: ' + method);
      },
      async apiPost(pathName, body) {
        if (pathName === '/api/net/tcp-ping') {
          if (body.host === 'dead.example.net') return { ok: false, error: 'TCP connect timed out after 1000 ms.' };
          return { ok: true, ms: 5 };
        }
        throw new Error('Ember host error for ' + pathName + ' (HTTP 404)');
      },
    };
    const S = loadSubs(stub);
    const dead = cloneProfile(1, 'builtin-darkpx', 'DarkPX'); dead.address = 'dead.example.net';
    const kcp = cloneProfile(2, 'builtin-darkpx', 'DarkPX'); kcp.address = 'dead.example.net'; kcp.params.network = 'kcp';
    const sb = P.parseLink('hysteria2://hy2pass@dead.example.net:443?sni=dead.example.net&alpn=h3#HY2');
    sb.id = 'p-hy2'; sb.subId = 'builtin-darkpx'; sb.group = 'DarkPX'; sb.lastPingMs = null; sb.ping = null;
    S.hydrateFromStore([dead, kcp, sb], []);
    const ping = await S.pingSubscription('builtin-darkpx');
    check('P-1 pre-filter fails unreachable TCP server without spawning', ping.measured === 2 && ping.failed === 1 && pinged.length === 2,
      JSON.stringify({ measured: ping.measured, failed: ping.failed, spawned: pinged.length }));
    check('P-1 pre-filter failure is honest on the profile', dead.lastPingMs === null && /TCP connect to dead\.example\.net/.test(dead.lastPingError || '') && dead.viaTunnel === false);
    check('P-1 UDP/sing-box profiles skip the pre-filter (PattNG exclusions)', kcp.lastPingMs === 55 && sb.lastPingMs === 55);
  }

  /* ---------- P-1/NEW-4: instant Stop ---------- */
  {
    let startedCount = 0;
    const pending = [];
    const procStops = [];
    const stub = {
      async svc(method, params) {
        if (method === 'v2ray.pingProfile') {
          startedCount++;
          return new Promise((resolve, reject) => pending.push({ resolve, reject }));
        }
        if (method === 'proc.stop') { procStops.push(params.name); return null; }
        if (method.startsWith('proc.')) return null;
        throw new Error('Unknown service method: ' + method);
      },
      async apiPost(pathName, body) {
        if (pathName === '/api/net/tcp-ping') return { ok: true, ms: 5 };
        if (pathName === '/api/v2ray/cancel-ping-run') {
          // Host kills the run's children: in-flight calls settle cancelled.
          for (const p of pending.splice(0)) p.reject(new Error('ping cancelled'));
          return { cancelled: 16 };
        }
        throw new Error('Ember host error for ' + pathName + ' (HTTP 404)');
      },
    };
    const S = loadSubs(stub);
    const profiles = [];
    for (let i = 0; i < 200; i++) profiles.push(cloneProfile(i, 'builtin-darkpx', 'DarkPX'));
    S.hydrateFromStore(profiles, []);
    const run = S.pingSubscription('builtin-darkpx');
    await new Promise(r => setTimeout(r, 60));
    check('P-1 fallback pool saturates at effective concurrency before Stop', startedCount === 5, 'started ' + startedCount);
    check('P-1 pingState reports the live run for the Stop button', S.pingState().running === true && S.pingState().total === 200);
    const stopAt = Date.now();
    await S.requestStop();
    const ping = await run;
    const settleMs = Date.now() - stopAt;
    check('P-1 Stop settles the run instantly', settleMs < 1000, 'settle ' + settleMs + ' ms');
    check('P-1 Stop reports stopped, queued profiles never started', ping.stopped === true && startedCount === 5, 'started ' + startedCount);
    check('P-1 cancelled profiles are not marked failed', profiles.every(p => !p.lastPingError && !p.failStreak));
    check('P-1 Stop also stops slot procs (fallback path)', procStops.length >= 5, 'procStops ' + procStops.length);
  }

  /* ---------- host: run-scoped cancel + orphan safety ---------- */
  {
    const M = require(path.join(ROOT, 'host', 'v2ray-manager.js'));
    function fakeChild(exitsOnKill) {
      const child = new EventEmitter();
      child.exitCode = null;
      child.killed = false;
      child.kills = [];
      child.stdin = { write: () => {}, end: () => {} };
      child.stderr = new EventEmitter();
      child.kill = (sig) => {
        child.kills.push(sig || 'SIGTERM');
        child.killed = true;
        if (exitsOnKill) { child.exitCode = 1; setImmediate(() => child.emit('exit', 1)); }
        return true;
      };
      return child;
    }
    // Cancel mid-start: child killed, call settles 'ping cancelled',
    // no active children remain, late same-run ping refuses pre-spawn.
    {
      const children = [];
      const mgr = M.createV2rayManager({
        corePaths: { path: () => 'xray.exe' },
        spawnImpl: () => { const c = fakeChild(true); children.push(c); return c; },
      });
      const p = mgr.pingProfile({ configText: '{}', socksPort: 10999, runId: 'run-a' });
      const settled = p.then(() => 'resolved', (e) => String(e.message || e));
      await new Promise(r => setTimeout(r, 30));
      check('HOST ping child registered under its run', mgr.activePingChildren() === 1);
      const cancel = await mgr.cancelPingRun({ runId: 'run-a' });
      check('HOST cancel kills the run child at once', cancel.cancelled === 1 && children[0].kills.length >= 1);
      check('HOST cancelled ping settles as ping cancelled', (await settled) === 'ping cancelled');
      check('HOST no active ping children after cancel (no orphans)', mgr.activePingChildren() === 0);
      let spawned = children.length;
      const late = await mgr.pingProfile({ configText: '{}', socksPort: 10999, runId: 'run-a' })
        .then(() => 'resolved', (e) => String(e.message || e));
      check('HOST late measurement of a cancelled run refuses pre-spawn', late === 'ping cancelled' && children.length === spawned);
      // A different run is unaffected (starts, then cancel-all cleans it).
      const p2 = mgr.pingProfile({ configText: '{}', socksPort: 10998, runId: 'run-b' });
      const settled2 = p2.then(() => 'resolved', (e) => String(e.message || e));
      await new Promise(r => setTimeout(r, 30));
      check('HOST other run unaffected by earlier cancel', mgr.activePingChildren() === 1);
      await mgr.cancelPingRun({});
      check('HOST cancel-all settles every ping child', (await settled2) === 'ping cancelled' && mgr.activePingChildren() === 0);
    }
    // Orphan safety: a child ignoring the polite kill gets SIGKILL.
    {
      const children = [];
      const mgr = M.createV2rayManager({
        corePaths: { path: () => 'xray.exe' },
        spawnImpl: () => { const c = fakeChild(false); children.push(c); return c; },
      });
      const p = mgr.pingProfile({ configText: '{}', socksPort: 10997, runId: 'run-c' });
      p.catch(() => {});
      await new Promise(r => setTimeout(r, 30));
      await mgr.cancelPingRun({ runId: 'run-c' });
      check('HOST polite kill sent first', children[0].kills[0] === 'SIGTERM', JSON.stringify(children[0].kills));
      await new Promise(r => setTimeout(r, 2200));
      check('HOST SIGKILL escalation leaves no stray core', children[0].kills.includes('SIGKILL'), JSON.stringify(children[0].kills));
      children[0].exitCode = 1; children[0].emit('exit', 1);
    }
  }

  /* ---------- P-1: renderer host-batch path (dispatch/poll/stop) ---------- */
  {
    // In-memory host implementing the batch verbs with pool semantics.
    const batches = new Map();
    let maxConc = 0, conc = 0, delayMs = 4;
    const stub = {
      async svc(method) {
        if (method.startsWith('proc.')) return null;
        throw new Error('Unknown service method: ' + method);
      },
      async apiPost(pathName, body) {
        if (pathName === '/api/v2ray/ping-batch') {
          let b = batches.get(body.runId);
          if (!b) {
            b = { queue: [], results: [], done: 0, total: 0, measured: 0, failed: 0,
                  cancelled: false, closed: false, finished: false, alive: 0, concurrency: body.concurrency };
            batches.set(body.runId, b);
            for (let slot = 0; slot < b.concurrency; slot++) {
              (async () => {
                b.alive++;
                for (;;) {
                  if (b.cancelled) break;
                  const item = b.queue.shift();
                  if (!item) { if (b.closed) break; await new Promise(r => setTimeout(r, 10)); continue; }
                  conc++; maxConc = Math.max(maxConc, conc);
                  await new Promise(r => setTimeout(r, delayMs));
                  conc--;
                  if (b.cancelled) break;
                  b.done++; b.measured++;
                  b.results.push({ key: item.key, ms: 66, error: null, viaTunnel: true });
                }
                if (--b.alive === 0) b.finished = true;
              })();
            }
          }
          if (b.cancelled) throw new Error('ping cancelled');
          b.queue.push(...body.items); b.total += body.items.length;
          if (body.final) b.closed = true;
          return { accepted: body.items.length, total: b.total, concurrency: b.concurrency };
        }
        if (pathName === '/api/v2ray/ping-batch-state') {
          const b = batches.get(body.runId);
          if (!b) throw new Error('unknown run');
          return { done: b.done, total: b.total, measured: b.measured, failed: b.failed,
                   cancelled: b.cancelled, finished: b.finished,
                   results: b.results.slice(body.since), next: b.results.length };
        }
        if (pathName === '/api/v2ray/cancel-ping-run') {
          const b = batches.get(body.runId);
          if (b) b.cancelled = true;
          return { cancelled: 1 };
        }
        throw new Error('Ember host error for ' + pathName + ' (HTTP 404)');
      },
    };
    const S = loadSubs(stub);
    const profiles = [];
    for (let i = 0; i < 1247; i++) profiles.push(cloneProfile(i, 'builtin-darkpx', 'DarkPX'));
    S.hydrateFromStore(profiles, []);
    let progress = 0;
    const ping = await S.pingSubscription('builtin-darkpx', () => { progress++; });
    check('P-1 host batch measures full 1,247 in one pass', ping.measured === 1247 && ping.failed === 0 && ping.concurrency === 16,
      JSON.stringify({ measured: ping.measured, failed: ping.failed, concurrency: ping.concurrency }));
    check('P-1 host batch pool actually runs 16-wide', maxConc === 16, 'maxConc ' + maxConc);
    check('P-1 batch results applied to profiles + progress per profile', profiles.every(p => p.lastPingMs === 66 && p.ping === 66) && progress === 1247);
    // Stop leg on the batch path.
    delayMs = 300;
    const run = S.pingSubscription('builtin-darkpx');
    await new Promise(r => setTimeout(r, 120));
    const stopAt = Date.now();
    await S.requestStop();
    const stoppedPing = await run;
    check('P-1 batch Stop settles instantly and reports stopped', Date.now() - stopAt < 1500 && stoppedPing.stopped === true,
      'settle ' + (Date.now() - stopAt) + ' ms measured ' + stoppedPing.measured);
  }

  /* ---------- HOST BATCH: real manager pool ---------- */
  {
    const M = require(path.join(ROOT, 'host', 'v2ray-manager.js'));
    let conc = 0, maxConc = 0;
    const ports = new Set();
    const mgr = M.createV2rayManager({
      corePaths: { path: () => 'xray.exe' },
      measureImpl: async ({ socksPort, key }) => {
        conc++; maxConc = Math.max(maxConc, conc); ports.add(socksPort);
        await new Promise(r => setTimeout(r, 5));
        conc--;
        if (key === 7) throw new Error('tunnel refused');
        return { ms: 42, status: 204 };
      },
    });
    const cfg = JSON.stringify({ inbounds: [{ protocol: 'socks', listen: '127.0.0.1', port: 10950 }], outbounds: [{ protocol: 'freedom' }] });
    const items = [];
    for (let i = 0; i < 200; i++) items.push({ key: i, configText: cfg, address: '127.0.0.1', port: 1, prefilter: false });
    // Two chunks, like the renderer dispatch.
    await mgr.pingBatch({ runId: 'batch-1', concurrency: 16, items: items.slice(0, 100), final: false });
    const ack = await mgr.pingBatch({ runId: 'batch-1', concurrency: 16, items: items.slice(100), final: true });
    check('HOST BATCH accepts chunks, total proves nothing dropped', ack.total === 200);
    let state;
    for (let i = 0; i < 100; i++) {
      state = await mgr.pingBatchState({ runId: 'batch-1', since: 0 });
      if (state.finished) break;
      await new Promise(r => setTimeout(r, 50));
    }
    check('HOST BATCH pool runs 16-wide on reusable slot ports', maxConc === 16 && ports.size <= 16,
      'maxConc ' + maxConc + ' ports ' + ports.size);
    check('HOST BATCH results complete + honest failure', state.finished && state.done === 200 && state.measured === 199 && state.failed === 1 &&
      state.results.find(r => r.key === 7).error === 'tunnel refused');
    // Prefilter leg: dead TCP target fails without measuring.
    let measured = 0;
    const mgr2 = M.createV2rayManager({
      corePaths: { path: () => 'xray.exe' },
      measureImpl: async () => { measured++; return { ms: 1, status: 204 }; },
    });
    await mgr2.pingBatch({ runId: 'batch-2', concurrency: 4, final: true, items: [
      { key: 0, configText: cfg, address: '127.0.0.1', port: 1, prefilter: true },
      { key: 1, configText: cfg, address: '127.0.0.1', port: 1, prefilter: false },
    ] });
    for (let i = 0; i < 100; i++) {
      state = await mgr2.pingBatchState({ runId: 'batch-2', since: 0 });
      if (state.finished) break;
      await new Promise(r => setTimeout(r, 50));
    }
    check('HOST BATCH pre-filter fails dead server unmeasured', state.failed === 1 && state.measured === 1 && measured === 1 &&
      /TCP connect/.test(state.results.find(r => r.key === 0).error));
    // Cancel leg: queued items never measure, run finishes.
    let started = 0;
    const mgr3 = M.createV2rayManager({
      corePaths: { path: () => 'xray.exe' },
      measureImpl: async () => { started++; await new Promise(r => setTimeout(r, 400)); return { ms: 1, status: 204 }; },
    });
    const many = [];
    for (let i = 0; i < 100; i++) many.push({ key: i, configText: cfg, address: '', port: 0, prefilter: false });
    await mgr3.pingBatch({ runId: 'batch-3', concurrency: 16, items: many, final: true });
    await new Promise(r => setTimeout(r, 60));
    await mgr3.cancelPingRun({ runId: 'batch-3' });
    for (let i = 0; i < 100; i++) {
      state = await mgr3.pingBatchState({ runId: 'batch-3', since: 0 });
      if (state.finished) break;
      await new Promise(r => setTimeout(r, 50));
    }
    check('HOST BATCH cancel: queued never start, run finishes cancelled',
      state.cancelled === true && state.finished === true && started === 16 && state.done === 0,
      JSON.stringify({ started, done: state.done }));
  }


  /* ---------- BUILD 2063 fix round locks (H-R2/H-R3/M-R8/M-R9, 16) ---------- */
  {
    const M = require(path.join(ROOT, 'host', 'v2ray-manager.js'));
    check('OWNER 16: host ping concurrency default locked at 16',
      M.PING_CONCURRENCY_DEFAULT === 16);
    const subsSrc = src('renderer/v2ray-subs.js');
    check('OWNER 16: renderer default 16, no hidden settings knob',
      /PING_CONCURRENCY_DEFAULT = 16/.test(subsSrc) &&
      !/settings\.pingConcurrency/.test(subsSrc));
    const { EventEmitter } = require('events');
    function fakeChild2() {
      const child = new EventEmitter();
      child.exitCode = null; child.killed = false; child.kills = [];
      child.stdin = { write: () => {}, end: () => {} };
      child.stderr = new EventEmitter();
      child.kill = (sig) => { child.kills.push(sig || 'SIGTERM'); child.killed = true;
        child.exitCode = 1; setImmediate(() => child.emit('exit', 1)); return true; };
      return child;
    }
    /* H-R2: sing-box batch item spawns the sing-box exe + run -c */
    {
      const spawns = [];
      const assigned = [];
      const mgr = M.createV2rayManager({
        corePaths: { path: (k) => '/bin/' + k },
        job: { assign: (c) => { assigned.push(c); return null; } },
        spawnImpl: (exe, args) => { spawns.push({ exe, args }); return fakeChild2(); },
      });
      const sbCfg = JSON.stringify({ inbounds: [{ type: 'socks', listen: '127.0.0.1', listen_port: 10950 }], outbounds: [{ type: 'direct' }] });
      await mgr.pingBatch({ runId: 'fix-sb', items: [{ key: 0, configText: sbCfg, engine: 'singbox', prefilter: false }], final: true });
      let st;
      for (let i = 0; i < 60; i++) { st = await mgr.pingBatchState({ runId: 'fix-sb', since: 0 }); if (st.finished) break; await new Promise(r => setTimeout(r, 50)); }
      check('H-R2 sing-box ping spawns sing-box exe with run -c (never xray)',
        spawns.length >= 1 && spawns[0].exe === '/bin/singbox' &&
        spawns[0].args[0] === 'run' && spawns[0].args[1] === '-c', JSON.stringify(spawns));
      check('H-R3 ping child assigned to kill-on-host-death job', assigned.length >= 1);
      /* M-R9: dispatch to finished batch refused by name */
      let dispatchErr = '';
      try { await mgr.pingBatch({ runId: 'fix-sb', items: [{ key: 1, configText: sbCfg, engine: 'singbox' }], final: true }); }
      catch (e) { dispatchErr = String(e.message || e); }
      check('M-R9 dispatch to finished batch refused by name',
        /already finished|dispatch is already closed/.test(dispatchErr), dispatchErr);
    }
    /* H-R3: second concurrent batch refused; cancel-all kills speed child */
    {
      const mgr = M.createV2rayManager({
        corePaths: { path: (k) => '/bin/' + k },
        measureImpl: async () => { await new Promise(r => setTimeout(r, 400)); return { ms: 1 }; },
      });
      const cfg = JSON.stringify({ inbounds: [{ protocol: 'socks', port: 10950 }], outbounds: [] });
      await mgr.pingBatch({ runId: 'fix-a', items: [{ key: 0, configText: cfg }], final: false });
      let secondErr = '';
      try { await mgr.pingBatch({ runId: 'fix-b', items: [{ key: 0, configText: cfg }], final: true }); }
      catch (e) { secondErr = String(e.message || e); }
      check('H-R3 second concurrent ping batch refused (reload collision)',
        /another ping run is already running/.test(secondErr), secondErr);
      await mgr.cancelPingRun({});
      const intSrc = src('host/integration.js');
      const quitSrc = src('host/quit-settle.js');
      const mainSrc = src('main.js');
      check('H-R3 job wired integration->manager; quit settle cancels ping',
        intSrc.includes('job: deps.job') && quitSrc.includes('this.ping.cancel') &&
        quitSrc.includes('cancelSync') && mainSrc.includes("svcRouter('v2ray.cancelPingRun', {})"));
    }
    /* M-R8: occupied scratch port refused, never measured through */
    {
      const net = require('net');
      const server = net.createServer(() => {});
      await new Promise(r => server.listen(0, '127.0.0.1', r));
      const port = server.address().port;
      let spawned = 0;
      const mgr = M.createV2rayManager({
        corePaths: { path: (k) => '/bin/' + k },
        spawnImpl: () => { spawned++; return fakeChild2(); },
      });
      let err = '';
      try { await mgr.pingProfile({ configText: '{}', socksPort: port }); }
      catch (e) { err = String(e.message || e); }
      server.close();
      check('M-R8 occupied scratch port refused pre-spawn (slot identity)',
        /already in use/.test(err) && spawned === 0, err + ' spawned=' + spawned);
    }

    /* Stop-instant: signal-killed child (exitCode null,
     * signalCode set) settles at once, never rides deadlines. */
    {
      const mgr = M.createV2rayManager({
        corePaths: { path: (k) => '/bin/' + k },
        spawnImpl: () => {
          const c = fakeChild2();
          c.kill = (sig) => { c.kills.push(sig || 'SIGTERM'); c.signalCode = 'SIGTERM';
            setImmediate(() => c.emit('exit', null, 'SIGTERM')); return true; };
          return c;
        },
      });
      const p = mgr.pingProfile({ configText: '{}', socksPort: 10996, runId: 'fix-sig' });
      const settled = p.then(() => 'resolved', (e) => String(e.message || e));
      await new Promise(r => setTimeout(r, 60));
      const t0 = Date.now();
      await mgr.cancelPingRun({ runId: 'fix-sig' });
      const msg = await settled;
      check('STOP signal-killed ping settles instantly as cancelled',
        msg === 'ping cancelled' && Date.now() - t0 < 1500,
        msg + ' settle ' + (Date.now() - t0) + ' ms');
    }
    /* RR-4: sing-box credential temp file dies synchronously
     * on quit-sync cancel; boot sweep removes crash leftovers;
     * RR-8: silence on the scratch port refuses. */
    {
      const fsx = require('fs'); const osx = require('os'); const pathx = require('path');
      const stale = pathx.join(osx.tmpdir(), 'ember-singbox-ping-999-rr4stale.json');
      fsx.writeFileSync(stale, '{"cred":"SENT"}');
      const spawns = [];
      const mgr = M.createV2rayManager({
        corePaths: { path: (k) => '/bin/' + k },
        spawnImpl: (exe, args) => { const c = fakeChild2();
          c.kill = (sig) => { c.kills.push(sig || 'SIGTERM'); c.signalCode = 'SIGTERM';
            setImmediate(() => c.emit('exit', null, 'SIGTERM')); return true; };
          spawns.push({ exe, args, c }); return c; },
        netImpl: { connect: () => { const sk = new EventEmitter();
          sk.destroy = () => {}; sk.setTimeout = () => {}; sk.write = () => {};
          setImmediate(() => sk.emit('error', new Error('refused'))); return sk; } },
      });
      check('RR-4 boot sweep removes crash-leftover credential temp', !fsx.existsSync(stale));
      const sbCfg = JSON.stringify({ inbounds: [{ type: 'socks', listen_port: 10994 }],
        outbounds: [{ type: 'direct', tag: 'proxy' }] });
      const p = mgr.pingProfile({ configText: sbCfg, socksPort: 10994, engine: 'singbox', runId: 'rr4' });
      const settled = p.then(() => 'resolved', (e) => String(e.message || e));
      await new Promise(r => setTimeout(r, 80));
      const tmp = spawns[0] && spawns[0].args[2];
      // BUILD 2064 CI repair: Windows has no POSIX mode bits (stat
      // reports 0o666); owner-only there is the per-user temp ACL.
      // Assert 0600 on POSIX, temp-dir residence on win32.
      check('RR-4 sing-box temp tracked, random-named, owner-only',
        !!tmp && fsx.existsSync(tmp) && mgr.tempFileCount() === 1 &&
        (process.platform === 'win32'
          ? tmp.startsWith(require('os').tmpdir())
          : (fsx.statSync(tmp).mode & 0o777) === 0o600), String(tmp));
      mgr.cancelPingRunSync({}); // quit-sync shape: no await
      check('RR-4 cancelSync unlinks credential temp synchronously (quit/crash settle)',
        !fsx.existsSync(tmp) && mgr.tempFileCount() === 0);
      check('RR-4 ping settles cancelled, no active children after exit',
        (await settled) === 'ping cancelled' && mgr.activePingChildren() === 0);
      const mainSrc = src('main.js'); const intSrc = src('host/integration.js');
      check('RR-4 quit wiring: cancelSync verb + engine-configs clear + boot tmp sweep',
        intSrc.includes('v2ray.cancelPingRunSync') &&
        mainSrc.includes("svcRouter('v2ray.cancelPingRunSync', {})") &&
        mainSrc.includes('clearStaleEngineConfigs(); } catch {}') &&
        mainSrc.includes('ember-(singbox-ping|v2ray-test)'));
      /* RR-8 silence != free */
      const mgr2 = M.createV2rayManager({
        corePaths: { path: (k) => '/bin/' + k },
        spawnImpl: () => fakeChild2(),
        netImpl: { connect: () => { const sk = new EventEmitter();
          sk.destroy = () => {}; sk.write = () => {};
          sk.setTimeout = (ms, cb) => setTimeout(cb, 10); return sk; } },
      });
      let silenceErr = '';
      try { await mgr2.pingProfile({ configText: '{}', socksPort: 10993 }); }
      catch (e) { silenceErr = String(e.message || e); }
      check('RR-8 assertPortFree silence refuses (not proven free)',
        /cannot be proven free/.test(silenceErr), silenceErr);
    }
  }

  console.log('\nbuild2063-wb: ' + pass + ' passed, ' + fail + ' failed');
  if (fail) { console.log('FAILURES: ' + failures.join(' | ')); process.exit(1); }
})().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
