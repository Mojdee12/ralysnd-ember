'use strict';
/* BUILD 2050 — Workstream B stub locks: quit settle (R-39 +
 * study §2.6, MLM P6). Fakes record call order; a hanging
 * Lantern settle proves the deadline; wg/warp spies prove
 * DEV-10 (vendor tunnels are NEVER stopped). Exit code is
 * the gate. */
const fs = require('fs');
const path = require('path');
const hostDir = path.join(__dirname, '..', 'host');
const { QuitSettle, SETTLE_DEADLINE_MS } = require(path.join(hostDir, 'quit-settle'));

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fakeProc(order) {
  return { stopAllCalls: 0, killAllSyncCalls: 0,
    async stopAll() { this.stopAllCalls++; order.push('proc.stopAll'); },
    killAllSync() { this.killAllSyncCalls++; order.push('proc.killAllSync'); } };
}

async function main() {
  ok(SETTLE_DEADLINE_MS === 10000, 'QS the async settle deadline is a named bound');

  /* ---- order: Lantern disconnect-then-stop BEFORE serial stopAll ---- */
  {
    const order = [];
    const proc = fakeProc(order);
    const lantern = { async settleForQuit() { order.push('lantern.settleForQuit'); return { stopped: true }; } };
    const qs = new QuitSettle({ proc, lantern, log: { log: () => {} } });
    const r = await qs.settleForQuit();
    ok(r.lanternStopped === true && r.timedOut === false, 'QS settle reports the Lantern stop');
    ok(order.join('>') === 'lantern.settleForQuit>proc.stopAll',
      'QS Lantern settles before the proc-family stopAll', order.join('>'));
    ok(proc.killAllSyncCalls === 0, 'QS a settle inside the deadline never needs the sync finish');
    const r2 = await qs.settleForQuit();
    ok(r2.alreadySettled === true && proc.stopAllCalls === 1, 'QS a second settleForQuit is a no-op');
  }

  /* ---- a Lantern settle failure does not strand stopAll ---- */
  {
    const order = [];
    const proc = fakeProc(order);
    const lantern = { async settleForQuit() { order.push('lantern.settleForQuit'); throw new Error('pipe gone'); } };
    const qs = new QuitSettle({ proc, lantern, log: { log: () => {} } });
    const r = await qs.settleForQuit();
    ok(r.lanternStopped === false && proc.stopAllCalls === 1,
      'QS Lantern failure is logged and stopAll still runs');
  }

  /* ---- no Lantern manager wired: stopAll alone ---- */
  {
    const order = [];
    const proc = fakeProc(order);
    const qs = new QuitSettle({ proc, log: { log: () => {} } });
    const r = await qs.settleForQuit();
    ok(proc.stopAllCalls === 1 && r.timedOut === false, 'QS settle without Lantern still stops the proc family');
  }

  /* ---- the deadline: a wedged settle is finished by the sync path, bounded ---- */
  {
    const order = [];
    const proc = fakeProc(order);
    const lantern = { settleForQuit() { order.push('lantern.settleForQuit'); return new Promise(() => {}); } };
    const qs = new QuitSettle({ proc, lantern, log: { log: () => {} }, deadlineMs: 60 });
    const t0 = Date.now();
    const r = await qs.settleForQuit();
    const elapsed = Date.now() - t0;
    ok(r.timedOut === true && r.syncFinished === true, 'QS deadline fires and the sync settle finishes the job');
    ok(proc.killAllSyncCalls === 1, 'QS the sync finish kills the proc family synchronously');
    ok(elapsed < 2000, 'QS settleForQuit resolves bounded by the deadline, not by the wedged child', elapsed + 'ms');
  }

  /* ---- syncSettle: the session-end path — safe with NO prior before-quit ---- */
  {
    const order = [];
    const proc = fakeProc(order);
    const lantern = { settleCalls: 0, async settleForQuit() { this.settleCalls++; return { stopped: true }; } };
    const qs = new QuitSettle({ proc, lantern, log: { log: () => {} } });
    qs.syncSettle();   // before-quit never fired (shutdown/logoff)
    ok(proc.killAllSyncCalls === 1, 'QS syncSettle ends proc-family children synchronously');
    ok(lantern.settleCalls === 0, 'QS syncSettle makes NO async Lantern call (session-end has no event loop budget)');
    ok(proc.stopAllCalls === 0, 'QS syncSettle never awaits the serial stopAll');
    qs.syncSettle();
    ok(proc.killAllSyncCalls === 2, 'QS syncSettle is safe to run twice');
    const r = await qs.settleForQuit();
    ok(r.alreadySettled === true, 'QS settleForQuit after syncSettle is a no-op (already settled)');
  }

  /* ---- DEV-10: WG/WARP vendor tunnels are NEVER stopped ---- */
  {
    const order = [];
    const proc = fakeProc(order);
    const wgSpy = { stopCalls: 0, async stop() { this.stopCalls++; }, async stopAll() { this.stopCalls++; } };
    const warpSpy = { stopCalls: 0, async stop() { this.stopCalls++; }, async disconnect() { this.stopCalls++; } };
    const lantern = { async settleForQuit() { return { stopped: false }; } };
    /* Even if a caller hands the settle every manager it has,
     * the module holds no wg/warp surface to call. */
    const qs = new QuitSettle({ proc, lantern, wg: wgSpy, warp: warpSpy,
      wgManager: wgSpy, warpManager: warpSpy, log: { log: () => {} } });
    await qs.settleForQuit();
    qs.syncSettle();
    ok(wgSpy.stopCalls === 0 && warpSpy.stopCalls === 0,
      'DEV-10: neither settle path ever stops a WG/WARP vendor tunnel');
    const src = fs.readFileSync(path.join(hostDir, 'quit-settle.js'), 'utf8');
    ok(!/wgManager|warpManager|\.wg\b|\.warp\b/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')),
      'DEV-10: quit-settle source holds no wg/warp manager reference (comments stripped)');
  }

  /* ---- concurrent settleForQuit calls join one settle ---- */
  {
    const order = [];
    const proc = fakeProc(order);
    let release;
    const lantern = { settleForQuit() { return new Promise((res) => { release = () => res({ stopped: true }); }); } };
    const qs = new QuitSettle({ proc, lantern, log: { log: () => {} } });
    const p1 = qs.settleForQuit();
    const p2 = qs.settleForQuit();
    ok(p1 === p2, 'QS concurrent settleForQuit calls share the in-flight settle');
    release();
    const r = await p1;
    ok(r.lanternStopped === true && proc.stopAllCalls === 1, 'QS the joined settle runs stopAll exactly once');
    await sleep(0);
  }

  console.log('--- quitsettle2050: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
