'use strict';
/* BUILD 2049 — Item 3 (Aether ladder) stub locks
 * (delta2049-aether.md). The REAL renderer/controllers.js is
 * loaded under a window stub; the aether core is a scripted
 * proc fake whose stage lines are fed per spawn, the data
 * probe rides a mode-driven speedTest fake, and the MASQUE
 * identity is a contents-controlled aetherReadIdentity fake.
 *
 * Under lock: the host carrier ladder H3→H2→H2+fragment→
 * H2+semi-python+fragment→H2+semi-python+tlshello with per-rung
 * env (AETHER_MASQUE_HTTP2 per rung, AETHER_MASQUE_H2_FRAGMENT
 * always 1/0), the 90 s per-rung stage budget with
 * scanCycleFailed early advance, per-network winner memory;
 * the 6-rung register ladder (scrubbed env, per-network
 * memory); identity validation on tunnel-masque.toml CONTENTS
 * re-checked per connect + refusal naming Reset; AETHER_IP
 * resolved per network; the 4-transfer data probe + trace
 * verdict (warp=off fatal) with the post-bridge fetch kept.
 * Exit code is the gate: 0 = all green. */
const fs = require('fs');
const path = require('path');

const rendererDir = path.join(__dirname, '..', 'renderer');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const VALID_TOML = 'device_id = "dev-123"\n' +
  'key_pem = "-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----"\n' +
  'cert_pem = "-----BEGIN CERTIFICATE-----\nDEF\n-----END CERTIFICATE-----"\n';

const S = {
  calls: [],
  storeData: {},
  identityText: VALID_TOML,
  probeMode: 'ok',        // ok | fail | down-small | trace-off | trace-silent
  lineScript: () => ['socks5 listening on 127.0.0.1:20810'],
  aetherSpawns: 0,
  regSpawns: 0,
  flipAtRegSpawn: 0,      // set identityText=VALID during this register spawn
  fetchTextCalls: 0,
  registerHangFirst: false,
};
function svcCalls(m, name) { return S.calls.filter(c => c[0] === m && (name === undefined || (c[1] && c[1].name === name))); }
async function svcImpl(method, params) {
  S.calls.push([method, params]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'proc.start': {
      if (params.name === 'aether') {
        S.aetherSpawns++;
        const lines = S.lineScript(S.aetherSpawns) || [];
        const ewRef = S.currentEw || EC.controllers.emberwarp;
        lines.forEach((l, i) => setTimeout(() => ewRef.onOutput(l), 30 + i * 20));
      }
      if (params.name === 'aether-register') {
        S.regSpawns++;
        if (S.flipAtRegSpawn === S.regSpawns) setTimeout(() => { S.identityText = VALID_TOML; }, 150);
      }
      return { ok: true };
    }
    case 'proc.state':
      if (params.name === 'aether-register') {
        if (S.registerHangFirst && S.regSpawns <= 1) return { running: true };
        return { running: false, exitCode: 0 };
      }
      return { running: true };
    case 'proc.stop': return { ok: true };
    case 'tun.state': return { state: 'up' };
    case 'tun.start': return { ok: true };
    case 'tun.stop': return { ok: true };
    default: return { ok: true };
  }
}
function speedTestFake(opts) {
  const url = String((opts && opts.url) || '');
  if (S.probeMode === 'fail') return { ok: false, error: 'fetch boom' };
  if (/generate_204/.test(url)) return { ok: true, status: 204, bytes: 0, ms: 1 };
  if (/__down\?bytes=/.test(url)) {
    return S.probeMode === 'down-small'
      ? { ok: true, status: 200, bytes: 1000, ms: 1 }
      : { ok: true, status: 200, bytes: 65536, ms: 1 };
  }
  if (url.includes('/post')) return { ok: true, status: 200, bytes: 10, ms: 1, text: String((opts && opts.body) || '') };
  if (/cdn-cgi\/trace/.test(url)) {
    if (S.probeMode === 'trace-off') return { ok: true, status: 200, bytes: 60, ms: 1, text: 'fl=1\nwarp=off\n' };
    if (S.probeMode === 'trace-silent') return { ok: false, error: 'no answer' };
    return { ok: true, status: 200, bytes: 60, ms: 1, text: 'fl=1\nwarp=on\n' };
  }
  return { ok: true, bytes: 1000, ms: 5 };
}
function reset() {
  S.calls = []; S.aetherSpawns = 0; S.regSpawns = 0; S.flipAtRegSpawn = 0; S.fetchTextCalls = 0;
  S.identityText = VALID_TOML; S.probeMode = 'ok'; S.registerHangFirst = false;
  S.lineScript = () => ['socks5 listening on 127.0.0.1:20810'];
}

global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { emberwarpEngine: 'aether', tunMode: true },
  ember: {
    call: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    store: { get: async k => (k in S.storeData ? S.storeData[k] : null), set: async (k, v) => { S.storeData[k] = v; } },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    speedTest: async opts => speedTestFake(opts),
    fetchText: async () => { S.fetchTextCalls++; return { ok: true, text: 'x' }; },
    writeEngineConfig: async name => 'C:\\ud\\engine-configs\\' + name,
    aetherReadIdentity: async () => S.identityText,
    onEvent: () => {},
  },
};
eval(fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n'));
const EC = global.window.EmberControllers;
const word = e => EC.engineState.get(e);
function newEw(netKey) {
  const ew = new EC.controllers.emberwarp.constructor('emberwarp');
  S.currentEw = ew;
  ew.aetherNetworkKeyOverride = netKey || 'testnet';
  ew.probeRetryDelayMs = 10;
  ew.tracePauseMs = 10;
  ew.traceBudgetMs = 2000;
  return ew;
}

(async () => {
  ok(!!EC && EC.MASQUE_RUNGS && EC.MASQUE_RUNGS.length === 5 && EC.AETHER_REGISTER_RUNGS.length === 6,
    'harness: controllers load; ladder shapes are 5 carrier rungs / 6 register rungs');

  /* ---------- C1: rung order + per-rung env + early advance + winner memory write ---------- */
  reset();
  S.lineScript = n => (n <= 2 ? ['no usable masque gateway found']
    : ['socks5 listening on 127.0.0.1:20810']);
  const ew1 = newEw('testnet');
  const t1 = Date.now();
  await ew1.start([], null, { proxyMode: false });
  const elapsed1 = Date.now() - t1;
  const envs = svcCalls('proc.start', 'aether').map(c => c[1].env);
  ok(word('emberwarp') === 'Connected' && envs.length === 3,
    'C1: ladder advanced h3→h2→h2frag and Connected on the third rung', 'spawns=' + envs.length + ' word=' + word('emberwarp'));
  ok(envs[0].AETHER_MASQUE_HTTP2 === '0' && envs[0].AETHER_MASQUE_H2_FRAGMENT === '0' &&
     envs[1].AETHER_MASQUE_HTTP2 === '1' && envs[1].AETHER_MASQUE_H2_FRAGMENT === '0' &&
     envs[2].AETHER_MASQUE_HTTP2 === '1' && envs[2].AETHER_MASQUE_H2_FRAGMENT === '1',
    'C1: per-rung env — HTTP2 0/1/1, H2_FRAGMENT always written (0/0/1)',
    JSON.stringify(envs.map(e => [e.AETHER_MASQUE_HTTP2, e.AETHER_MASQUE_H2_FRAGMENT])));
  ok(elapsed1 < 20000, 'C1: scanCycleFailed advanced the failed rungs immediately (no 90 s budget burn)', elapsed1 + ' ms');
  ok(S.storeData['aetherCarrierRung:testnet'] === 'h2frag',
    'C1: the winner is remembered per network', String(S.storeData['aetherCarrierRung:testnet']));
  ok(svcCalls('tun.start').length === 1 && S.fetchTextCalls >= 1,
    'C1: TUN bridge rose after the probe and the post-bridge fetch ran (kept, D6)');
  await ew1.stop();

  /* ---------- C2: winner memory — the remembered rung goes first ---------- */
  reset();
  const ew2 = newEw('testnet');
  await ew2.start([], null, { proxyMode: true });
  const envs2 = svcCalls('proc.start', 'aether').map(c => c[1].env);
  ok(envs2.length === 1 && envs2[0].AETHER_MASQUE_HTTP2 === '1' && envs2[0].AETHER_MASQUE_H2_FRAGMENT === '1' &&
     word('emberwarp') === 'Connected',
    'C2: second connect starts on the remembered h2frag rung and connects in one spawn');
  await ew2.stop();

  /* ---------- C3: per-rung stage budget bounds a silent rung ---------- */
  reset();
  const ew3 = newEw('net-budget');
  ew3.aetherStageBudgetMs = 600;
  S.lineScript = n => (n === 1 ? [] : ['socks5 listening on 127.0.0.1:20810']);
  const t3 = Date.now();
  await ew3.start([], null, { proxyMode: true });
  const elapsed3 = Date.now() - t3;
  const envs3 = svcCalls('proc.start', 'aether').map(c => c[1].env);
  ok(envs3.length === 2 && envs3[1].AETHER_MASQUE_HTTP2 === '1' && word('emberwarp') === 'Connected' && elapsed3 < 15000,
    'C3: a silent rung is abandoned at its stage budget and the ladder moves on', 'spawns=' + envs3.length + ' elapsed=' + elapsed3);
  await ew3.stop();

  /* ---------- C4: register ladder — rung order, scrubbed env, semipy TLS, memory ---------- */
  reset();
  S.identityText = null; // no identity contents at all
  S.flipAtRegSpawn = 5;   // the semipy rung makes it
  const ew4 = newEw('testnet');
  await ew4.start([], null, { proxyMode: true });
  const regCalls = svcCalls('proc.start', 'aether-register');
  ok(regCalls.length === 5 && word('emberwarp') === 'Connected',
    'C4: register ladder walked 5 rungs to the semipy success, then the carrier connected', 'regs=' + regCalls.length);
  /* BUILD 2049 WS-C (review H-2): this lock previously asserted
   * the MALFORMED shape — `--ech <uri>`, the DNS URI sitting in
   * the ECH mode slot, written from the implementation instead
   * of from the reference. The reference argv (AetherCore.kt
   * runRegisterAttempt) is the consecutive triple
   * `--ech auto --ech-dns <uri>`; the lock now asserts exactly
   * that, in position, on every ECH rung. */
  const echTriple = (args, uri) => {
    const i = args.indexOf('--ech');
    return i >= 0 && args[i + 1] === 'auto' && args[i + 2] === '--ech-dns' && args[i + 3] === uri;
  };
  ok(echTriple(regCalls[0][1].args, 'udp://1.1.1.1') &&
     echTriple(regCalls[1][1].args, 'https://1.1.1.1/dns-query') &&
     echTriple(regCalls[2][1].args, 'tcp://8.8.8.8') && !regCalls[3][1].args.includes('--ech'),
    'C4: register rung order ech-udp → ech-doh → ech-tcp → plain (Android args, --ech auto --ech-dns <uri>)',
    JSON.stringify(regCalls.map(c => c[1].args.filter(a => String(a).includes('://') || a === '--ech' || a === 'auto' || a === '--ech-dns'))));
  ok(!('AETHER_SOCKS' in regCalls[0][1].env) && !('AETHER_SCAN' in regCalls[0][1].env) &&
     !('AETHER_IP' in regCalls[0][1].env) && regCalls[0][1].env.RUST_LOG === 'info',
    'C4: register env is scrubbed (no AETHER_* carrier keys, RUST_LOG=info)');
  ok(typeof regCalls[4][1].env.AETHER_TLS_CIPHERS === 'string' && regCalls[4][1].env.AETHER_MASQUE_H2_FRAGMENT === '1',
    'C4: the semipy register rung carries the semi-python TLS env + fragment');
  ok(S.storeData['aetherRegisterRung:testnet'] === 'semipy',
    'C4: the winning register rung is remembered per network', String(S.storeData['aetherRegisterRung:testnet']));
  await ew4.stop();

  /* ---------- C4b: the tlshello register rung starts the Xray exit first ---------- */
  reset();
  S.identityText = null; S.flipAtRegSpawn = 6;
  const ew4b = newEw('net-tlshello');
  await ew4b.start([], null, { proxyMode: true });
  const regCallsB = svcCalls('proc.start', 'aether-register');
  ok(regCallsB.length === 6 && svcCalls('proc.start', 'aether-exit').length >= 1 &&
     /^socks5:\/\/127\.0\.0\.1:\d+$/.test(regCallsB[5][1].env.AETHER_UPSTREAM || ''),
    'C4b: tlshello rung spawns the Xray exit and carries AETHER_UPSTREAM',
    JSON.stringify(regCallsB[5] && regCallsB[5][1].env.AETHER_UPSTREAM));
  await ew4b.stop();

  /* ---------- C4c: a hung register rung is bounded by its rung budget ---------- */
  reset();
  S.identityText = null; S.registerHangFirst = true; S.flipAtRegSpawn = 2;
  const ew4c = newEw('net-hang');
  ew4c.registerRungBudgetMs = 400;
  const t4c = Date.now();
  await ew4c.start([], null, { proxyMode: true });
  ok(svcCalls('proc.start', 'aether-register').length === 2 && (Date.now() - t4c) < 15000 &&
     word('emberwarp') === 'Connected',
    'C4c: rung 1 hangs → stopped at its budget, rung 2 succeeds', 'regs=' + svcCalls('proc.start', 'aether-register').length);
  await ew4c.stop();

  /* ---------- C5: identity CONTENTS validation + refusal naming Reset ---------- */
  ok(EC.aetherIdentityValid(VALID_TOML) === true, 'C5: a complete identity validates');
  /* Android's checks verbatim: cert BEGIN+END present, a
   * key_pem line, a PRIVATE KEY marker, and a -----END
   * somewhere — so the failing variants remove the cert end,
   * the device_id, the key marker, or every END. */
  ok(EC.aetherIdentityValid(VALID_TOML.replace('-----END CERTIFICATE-----', '')) === false &&
     EC.aetherIdentityValid(VALID_TOML.replace('device_id = "dev-123"\n', '')) === false &&
     EC.aetherIdentityValid(VALID_TOML.replace(/PRIVATE KEY-----/g, 'RSA KEY-----')) === false &&
     EC.aetherIdentityValid(VALID_TOML.replace(/-----END [A-Z ]+-----/g, '')) === false &&
     EC.aetherIdentityValid(null) === false && EC.aetherIdentityValid('') === false,
    'C5: missing cert end / device_id / key marker / any END / empty all fail validation');
  reset();
  S.lineScript = () => ['CERTIFICATE_AND_PRIVATE_KEY_MISMATCH'];
  const ew5 = newEw('net-refusal');
  ew5.aetherStageBudgetMs = 500;
  let err5 = null;
  try { await ew5.start([], null, { proxyMode: true }); } catch (e) { err5 = e; }
  ok(!!err5 && /Reset/.test(err5.message) && svcCalls('proc.start', 'aether').length === 1 && word('emberwarp') === 'Failed',
    'C5: an identity refusal breaks the ladder at once and the error names Reset identity',
    (err5 && err5.message) + ' spawns=' + svcCalls('proc.start', 'aether').length);

  /* ---------- C6: AETHER_IP family resolution ---------- */
  reset();
  const ew6 = newEw('net-fam');
  await ew6.start([], null, { proxyMode: true });
  const envFamDefault = svcCalls('proc.start', 'aether')[0][1].env;
  ok(envFamDefault.AETHER_IP === 'v4', 'C6: no IPv6-route bridge answer → family v4', envFamDefault.AETHER_IP);
  await ew6.stop();
  reset();
  const ew6b = newEw('net-fam');
  ew6b.aetherFamilyOverride = 'both';
  await ew6b.start([], null, { proxyMode: true });
  const envFamBoth = svcCalls('proc.start', 'aether')[0][1].env;
  ok(envFamBoth.AETHER_IP === 'both', 'C6: a global IPv6 route resolves the family to both', envFamBoth.AETHER_IP);
  await ew6b.stop();

  /* ---------- C7: data probe + trace verdict ---------- */
  reset(); S.probeMode = 'ok';
  const probeOk = await EC.aetherDataProbe(20810);
  ok(probeOk.ok === true, 'C7: the 4-transfer probe passes when every transfer lands', JSON.stringify(probeOk));
  S.probeMode = 'down-small';
  const probeDown = await EC.aetherDataProbe(20810);
  ok(probeDown.ok === false && /down=/.test(probeDown.detail || ''),
    'C7: a short download fails the probe with its down= detail', JSON.stringify(probeDown));
  S.probeMode = 'ok';
  ok((await EC.aetherTraceVerdict(20810, { budgetMs: 1000, pauseMs: 10 })) === 'verified',
    'C7: trace warp=on → verified');
  S.probeMode = 'trace-off';
  ok((await EC.aetherTraceVerdict(20810, { budgetMs: 1000, pauseMs: 10 })) === 'off',
    'C7: trace warp=off → off (fatal class)');
  S.probeMode = 'trace-silent';
  ok((await EC.aetherTraceVerdict(20810, { budgetMs: 300, pauseMs: 10 })) === 'silent',
    'C7: trace silence inside the budget → silent (exit unverified, not fatal)');

  /* ---------- C7b: warp=off is FATAL to the rung; silence is not ---------- */
  reset(); S.probeMode = 'trace-off';
  const ew7 = newEw('net-off');
  ew7.aetherStageBudgetMs = 2000;
  let err7 = null;
  try { await ew7.start([], null, { proxyMode: true }); } catch (e) { err7 = e; }
  ok(!!err7 && /warp=off/.test(err7.message) && word('emberwarp') === 'Failed',
    'C7b: a probe-passing rung whose trace says warp=off FAILS (egress is not WARP)', err7 && err7.message);
  reset(); S.probeMode = 'trace-silent';
  const ew7b = newEw('net-silent');
  ew7b.traceBudgetMs = 300;
  await ew7b.start([], null, { proxyMode: true });
  const logs7 = svcCalls('shell.log').map(c => String(c[1].line || ''));
  ok(word('emberwarp') === 'Connected' && logs7.some(l => /exitUnverified=1/.test(l)),
    'C7b: trace silence leaves the rung standing, Connected, with exitUnverified=1 logged',
    JSON.stringify(logs7.filter(l => /aether/.test(l))));
  await ew7b.stop();

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
