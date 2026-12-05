'use strict';
/* BUILD 2057 (W-TUN) — regression locks for the bansos
 * analysis findings owned by the TUN workstream:
 *   M-1   MIB_IF_ROW2 counter offsets (tun-manager read +
 *         fake-koffi fixture): the real offsets, pinned by a
 *         Go offsetof print against the core's pinned
 *         golang.org/x/sys v0.49.0 windows.MibIfRow2, are
 *         InOctets 1208 / OutOctets 1280 — NOT 56/88 (inside
 *         the Alias string).
 *   M-12  TUN start guard: two concurrent starts with
 *         DIFFERENT names → exactly one bridge spawn; the
 *         second refused with a named error; stop() tracks
 *         the winner.
 *   L-15  adapter-table sweep: a mid-sweep error returns a
 *         partial table MARKED incomplete (+ logged); the
 *         cap is raised past 512 and reaching it while
 *         adapters still answer is marked too.
 *   L-16  a fractional port (1080.5) is refused.
 *   M-9   aether hasIpv6Route requires a real ::/0 default
 *         route, not merely a global IPv6 address.
 *   L-17  aether network-info probe failure takes the
 *         'unknown' path; a genuinely empty SUCCESSFUL
 *         probe still produces the empty-network key.
 * Harness mirrors tun2050-stub-test.cjs. Exit code is the
 * gate. Run: node electron/tools/repair2057-tun-stub-test.cjs */
const path = require('path');
const crypto = require('crypto');
const hostDir = path.join(__dirname, '..', 'host');
const { TunManager, win32AdapterBytes, win32AdapterTable,
  IF_SWEEP_MAX, IF_ROW2_IN_OCTETS_OFF, IF_ROW2_OUT_OCTETS_OFF } =
  require(path.join(hostDir, 'tun-manager'));
const { createFakeKoffi } = require(path.join(__dirname, 'fake-koffi.cjs'));
const { createAetherNetworkInfo, computeAetherNetworkInfo, aetherNetworkKeyRaw } =
  require(path.join(hostDir, 'aether-network'));

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};

/* ---------- shared fakes (tun2050 shapes) ---------- */
function fakeProc() {
  const f = {
    spawns: [], hooks: [], states: new Map(), stopPIDCalls: [],
    startGate: null,
    addLineHook(h) { f.hooks.push(h); },
    async start(spec) {
      f.spawns.push(spec);
      if (f.startGate) await f.startGate;
      f.states.set(spec.name, { name: spec.name, running: true, pid: 4242, exitCode: -1, exited: false });
      return Object.assign({}, f.states.get(spec.name));
    },
    state(name) { return f.states.get(name) || { name, running: false, exitCode: -1, exited: false }; },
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
function makeMgr(proc) {
  const logs = [], events = [];
  const mgr = new TunManager({ proc,
    log: { log: (l) => logs.push(l) },
    emit: (ev) => events.push(ev),
    adapterBytes: () => ({ up: 0, down: 0, ok: false }),
    now: () => 1700000000000 });
  return { mgr, logs, events };
}
/* A koffi stub whose GetIfEntry2 fills a FULL MIB_IF_ROW2:
 * the alias string at 28 (so offsets 56/88 hold alias bytes,
 * exactly as on a real adapter) and the counters ONLY at
 * the real offsets. */
function counterKoffi(inOctets, outOctets) {
  return { load: () => ({ func: () => (row) => {
    row.write('Firefox VPN Adapter', 28, 'utf16le');
    row.writeBigUInt64LE(BigInt(inOctets), IF_ROW2_IN_OCTETS_OFF);
    row.writeBigUInt64LE(BigInt(outOctets), IF_ROW2_OUT_OCTETS_OFF);
    return 0;
  } }) };
}
/* A koffi stub for the adapter-table sweep: adapters is a
 * Map idx -> alias; throwAt (optional) makes that index's
 * GetIfEntry2 throw mid-sweep. */
function tableKoffi(adapters, throwAt) {
  return { load: () => ({ func: () => (row) => {
    const idx = row.readUInt32LE(8);
    if (throwAt === idx) throw new Error('sweep boom at ' + idx);
    const alias = adapters.get(idx);
    if (!alias) return 5;
    row.write(alias, 28, 'utf16le');
    return 0;
  } }) };
}

async function main() {
  /* ================= M-1: counter offsets ================= */
  ok(IF_ROW2_IN_OCTETS_OFF === 1208 && IF_ROW2_OUT_OCTETS_OFF === 1280,
    'M-1: exported offsets are the Go-offsetof-pinned values (InOctets 1208, OutOctets 1280)',
    IF_ROW2_IN_OCTETS_OFF + '/' + IF_ROW2_OUT_OCTETS_OFF);
  {
    /* The shipped fixture: fake-koffi's GetIfEntry2 must
     * plant its counters where the manager now reads. */
    const fake = createFakeKoffi();
    const bytes = win32AdapterBytes({ koffi: fake });
    const r = bytes(7);
    ok(r.ok === true && r.down === 123456 && r.up === 654321,
      'M-1: win32AdapterBytes over the fake-koffi fixture returns its planted counters (down=InOctets 123456, up=OutOctets 654321)',
      JSON.stringify(r));
    ok(fake.__fake.faults.length === 0, 'M-1: the fixture run leaves no fake-koffi faults',
      fake.__fake.faults.join(' | '));
  }
  {
    /* The biting lock: a full row whose 56/88 bytes are
     * ALIAS characters. The old offsets would return those
     * alias bytes; the manager must return the counters
     * planted at the real offsets instead. */
    const bytes = win32AdapterBytes({ koffi: counterKoffi(900001, 800002) });
    const r = bytes(7);
    ok(r.ok === true && r.down === 900001 && r.up === 800002,
      'M-1: with alias bytes at 56/88, the manager returns the REAL-offset counters, not alias bytes',
      JSON.stringify(r));
    const probe = Buffer.alloc(1368);
    counterKoffi(900001, 800002).load().func()(probe);
    ok(probe.readBigUInt64LE(56) !== 900001n && probe.readBigUInt64LE(88) !== 800002n,
      'M-1: the lock fixture provably differs at the old offsets (the old read cannot pass it)');
  }

  /* ================= M-12: concurrent starts ================= */
  {
    const proc = fakeProc();
    let release;
    proc.startGate = new Promise((res) => { release = res; });
    const { mgr } = makeMgr(proc);
    const p1 = mgr.start({ name: 'first', socksPort: 10808 });
    let e2 = '';
    const p2 = mgr.start({ name: 'second', socksPort: 10809 })
      .catch((e) => { e2 = e.message; });
    release();
    const st1 = await p1; await p2;
    ok(st1.state === 'starting' && st1.name === 'first', 'M-12: the first concurrent start wins');
    ok(e2 === 'tun start already in progress',
      'M-12: the second concurrent start (DIFFERENT name) is refused with the named error', e2);
    ok(proc.spawns.length === 1 && proc.spawns[0].name === 'tun-first',
      'M-12: exactly ONE bridge spawn for two concurrent starts', 'spawns=' + proc.spawns.length);
    const stopped = await mgr.stop();
    ok(stopped.state === 'idle' && proc.stopPIDCalls.length === 1 && proc.stopPIDCalls[0].name === 'tun-first',
      'M-12: stop() still tracks the winner (tun-first)');
    /* the guard is released once the start settles */
    const st3 = await mgr.start({ name: 'third', socksPort: 10810 });
    ok(st3.state === 'starting' && proc.spawns.length === 2,
      'M-12: a later sequential start proceeds (guard released in the finally)');
    await mgr.stop();
  }

  /* ================= L-16: fractional port ================= */
  {
    const proc = fakeProc();
    const { mgr } = makeMgr(proc);
    let e = '';
    try { await mgr.start({ name: 'xray', socksPort: 1080.5 }); } catch (err) { e = err.message; }
    ok(/bad socks port/.test(e) && proc.spawns.length === 0,
      'L-16: fractional port 1080.5 is refused before any spawn', e);
  }

  /* ================= L-15: adapter-table sweep ================= */
  ok(IF_SWEEP_MAX > 512, 'L-15: the sweep cap is raised past 512', 'cap=' + IF_SWEEP_MAX);
  {
    const logs = [];
    const table = win32AdapterTable({ koffi: tableKoffi(new Map([[1, 'One'], [2, 'Two']]), 3),
      log: { log: (l) => logs.push(l) } });
    const rows = table();
    ok(rows.length === 2 && rows.incomplete === true,
      'L-15: a mid-sweep error returns the partial table MARKED incomplete',
      'rows=' + rows.length + ' incomplete=' + rows.incomplete);
    ok(logs.some((l) => /INCOMPLETE/.test(l)), 'L-15: the incomplete sweep is logged');
  }
  {
    const table = win32AdapterTable({ koffi: tableKoffi(new Map([[1, 'One'], [2, 'Two'], [3, 'Three']])),
      sweepMax: 2 });
    const rows = table();
    ok(rows.length === 2 && rows.incomplete === true,
      'L-15: reaching the cap while adapters still answer is marked incomplete too');
  }
  {
    const table = win32AdapterTable({ koffi: tableKoffi(new Map([[1, 'One']])) });
    const rows = table();
    ok(rows.length === 1 && !rows.incomplete && rows[0].alias === 'One',
      'L-15: a complete sweep is NOT marked incomplete');
  }

  /* ================= M-9 + L-17: aether-network ================= */
  const IFACES_V6 = {
    Ethernet: [
      { address: '192.168.1.10', family: 'IPv4', internal: false },
      { address: '2001:db8:85a3::8a2e:370:7334', family: 'IPv6', internal: false },
    ],
  };
  function aetherDeps(opts) {
    return {
      networkInterfaces: () => IFACES_V6,
      execFile: (file, args, opts2, cb) => {
        const cmd = (args || []).join(' ');
        setTimeout(() => {
          if (opts.fail === 'all' || (opts.fail === 'netsh' && file === 'netsh.exe') ||
              (opts.fail === 'ps' && file === 'powershell.exe')) {
            cb(new Error('probe boom')); return;
          }
          if (file === 'netsh.exe') { cb(null, opts.ssidOut || ''); return; }
          if (cmd.includes('::/0')) { cb(null, opts.v6Out || ''); return; }
          cb(null, opts.gwOut || '');
        }, 1);
      },
    };
  }
  {
    const noRoute = await createAetherNetworkInfo(aetherDeps({ gwOut: '192.168.1.1\r\n', v6Out: '' })).get();
    ok(noRoute.hasIpv6Route === false,
      'M-9: a global IPv6 ADDRESS with NO ::/0 route → hasIpv6Route false');
    const withRoute = await createAetherNetworkInfo(aetherDeps({ gwOut: '192.168.1.1\r\n', v6Out: '2001:db8::1\r\n' })).get();
    ok(withRoute.hasIpv6Route === true,
      'M-9: a real ::/0 default route (NextHop probed) → hasIpv6Route true');
    ok(computeAetherNetworkInfo(IFACES_V6, '192.168.1.1', '', '').hasIpv6Route === false &&
       computeAetherNetworkInfo(IFACES_V6, '192.168.1.1', '', '2001:db8::1').hasIpv6Route === true,
      'M-9: compute() with the probed NextHop keys the verdict on the route, not the address');
  }
  {
    const failed = await createAetherNetworkInfo(aetherDeps({ fail: 'netsh', gwOut: '192.168.1.1\r\n' })).get();
    ok(failed.key === 'unknown' && failed.hasIpv6Route === false,
      'L-17: a netsh probe failure takes the unknown path (no key built from empty SSID)');
    const failedPs = await createAetherNetworkInfo(aetherDeps({ fail: 'ps' })).get();
    ok(failedPs.key === 'unknown', 'L-17: a PowerShell probe failure takes the unknown path');
    const empty = await createAetherNetworkInfo(aetherDeps({ gwOut: '', ssidOut: '', v6Out: '' })).get();
    const wantKey = crypto.createHash('sha256')
      .update(aetherNetworkKeyRaw('', ['Ethernet'], '')).digest('hex');
    ok(empty.key === wantKey && empty.key !== 'unknown',
      'L-17: a genuinely empty SUCCESSFUL probe still produces the empty-network key (distinguishable from a failure)',
      empty.key);
  }

  console.log('--- repair2057-tun: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
