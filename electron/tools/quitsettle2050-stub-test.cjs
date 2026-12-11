'use strict';
/* BUILD 2050 — Workstream B stub locks: quit settle (R-39 +
 * study §2.6, MLM P6). Fakes record call order; a hanging
 * Lantern settle proves the deadline. Exit code is the gate.
 * (DEV-10 — the wg/warp vendor-tunnel spy section — retired
 * with the 2059 engine cut: quit-settle.js holds no wg/warp
 * surface anymore, so there is nothing to spy on.) */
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

  /* ---- BUILD 2062 (H-3): disarm LAST, after the tunnels are down ---- */
  {
    const order = [];
    const proc = fakeProc(order);
    const lantern = { async settleForQuit() { order.push('lantern.settleForQuit'); return { stopped: true }; } };
    const killswitch = { disarmCalls: 0, async disarm() { this.disarmCalls++; order.push('killswitch.disarm'); return { armed: false, interfaceIndex: 7 }; } };
    const qs = new QuitSettle({ proc, lantern, log: { log: () => {} }, killswitch });
    const r = await qs.settleForQuit();
    ok(order.join('>') === 'lantern.settleForQuit>proc.stopAll>killswitch.disarm',
      'QS H-3 disarm runs LAST (after Lantern stop + proc stopAll)', order.join('>'));
    ok(r.killSwitchDisarmed === true, 'QS H-3 settle reports the disarm', JSON.stringify(r));
    ok(killswitch.disarmCalls === 1, 'QS H-3 disarm runs exactly once');
  }

  /* ---- H-3: a disarm failure never strands the settle or throws ---- */
  {
    const order = [];
    const proc = fakeProc(order);
    const killswitch = { async disarm() { order.push('killswitch.disarm'); throw new Error('helper gone'); } };
    const qs = new QuitSettle({ proc, log: { log: () => {} }, killswitch });
    const r = await qs.settleForQuit();
    ok(r.killSwitchDisarmed === false && proc.stopAllCalls === 1, 'QS H-3 disarm failure is logged, settle still completes');
  }

  /* ---- H-3: syncSettle disarms synchronously (session-end path) ---- */
  {
    const order = [];
    const proc = fakeProc(order);
    const killswitch = { disarmSyncCalls: 0, disarmSync() { this.disarmSyncCalls++; order.push('killswitch.disarmSync'); } };
    const qs = new QuitSettle({ proc, log: { log: () => {} }, killswitch });
    qs.syncSettle();
    ok(order.join('>') === 'proc.killAllSync>killswitch.disarmSync',
      'QS H-3 syncSettle disarms after killing the proc family', order.join('>'));
    ok(killswitch.disarmSyncCalls === 1, 'QS H-3 sync disarm runs once');
    qs.syncSettle();
    ok(killswitch.disarmSyncCalls === 2, 'QS H-3 sync disarm is safe to run twice (idempotent helper)');
  }

  /* ---- H-3: no killswitch dep wired — settle is unchanged ---- */
  {
    const proc = fakeProc([]);
    const qs = new QuitSettle({ proc, log: { log: () => {} } });
    const r = await qs.settleForQuit();
    ok(r.killSwitchDisarmed === false && proc.stopAllCalls === 1, 'QS H-3 settle without a killswitch dep still works');
  }

  /* ---- BUILD 2062 (H-7): restore the system proxy AFTER the kill-switch disarm ---- */
  {
    const order = [];
    const proc = fakeProc(order);
    const lantern = { async settleForQuit() { order.push('lantern.settleForQuit'); return { stopped: true }; } };
    const killswitch = { async disarm() { order.push('killswitch.disarm'); return { armed: false, interfaceIndex: 7 }; } };
    const sysproxy = { restoreCalls: 0, async restore() { this.restoreCalls++; order.push('sysproxy.restore'); return { restored: true, ours: false }; } };
    const qs = new QuitSettle({ proc, lantern, log: { log: () => {} }, killswitch, sysproxy });
    const r = await qs.settleForQuit();
    ok(order.join('>') === 'lantern.settleForQuit>proc.stopAll>killswitch.disarm>sysproxy.restore',
      'QS H-7 restore runs AFTER the kill-switch disarm', order.join('>'));
    ok(r.sysproxyRestored === true, 'QS H-7 settle reports the restore', JSON.stringify(r));
    ok(sysproxy.restoreCalls === 1, 'QS H-7 restore runs exactly once');
  }

  /* ---- H-7: a restore failure never strands the settle or throws ---- */
  {
    const order = [];
    const proc = fakeProc(order);
    const sysproxy = { async restore() { order.push('sysproxy.restore'); throw new Error('helper gone'); } };
    const qs = new QuitSettle({ proc, log: { log: () => {} }, sysproxy });
    const r = await qs.settleForQuit();
    ok(r.sysproxyRestored === false && proc.stopAllCalls === 1, 'QS H-7 restore failure is logged, settle still completes');
  }
  /* ---- L-4/W-10: the flag keys off ours === false, not the
   * (nonexistent) restored field ---- */
  {
    const order = [];
    const proc = { async stopAll() { order.push('proc.stopAll'); } };
    const sysproxy = { async restore() { return { enabled: true, server: '127.0.0.1:10808', ours: true, taken: false, takenBy: '' }; } };
    const qs = new QuitSettle({ proc, log: { log: () => {} }, sysproxy });
    const r = await qs.settleForQuit();
    ok(r.sysproxyRestored === false, 'QS L-4 restore that leaves our setting in place (ours:true) reports NOT restored', JSON.stringify(r));
  }
  {
    const proc = { async stopAll() {} };
    const sysproxy = { async restore() { return { restored: true }; } };
    const qs = new QuitSettle({ proc, log: { log: () => {} }, sysproxy });
    const r = await qs.settleForQuit();
    ok(r.sysproxyRestored === false, 'QS L-4 a result carrying only restored:true (no ours field) reports NOT restored — the old vacuous-true case', JSON.stringify(r));
  }
  {
  }

  /* ---- H-7: syncSettle restores synchronously (session-end path) ---- */
  {
    const order = [];
    const proc = fakeProc(order);
    const killswitch = { disarmSync() { order.push('killswitch.disarmSync'); } };
    const sysproxy = { restoreSyncCalls: 0, restoreSync() { this.restoreSyncCalls++; order.push('sysproxy.restoreSync'); } };
    const qs = new QuitSettle({ proc, log: { log: () => {} }, killswitch, sysproxy });
    qs.syncSettle();
    ok(order.join('>') === 'proc.killAllSync>killswitch.disarmSync>sysproxy.restoreSync',
      'QS H-7 syncSettle restores after the kill-switch disarm', order.join('>'));
    ok(sysproxy.restoreSyncCalls === 1, 'QS H-7 sync restore runs once');
  }

  /* ---- H-7: no sysproxy dep wired — settle is unchanged ---- */
  {
    const proc = fakeProc([]);
    const qs = new QuitSettle({ proc, log: { log: () => {} } });
    const r = await qs.settleForQuit();
    ok(r.sysproxyRestored === false && proc.stopAllCalls === 1, 'QS H-7 settle without a sysproxy dep still works');
  }

  console.log('--- quitsettle2050: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
