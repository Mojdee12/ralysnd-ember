'use strict';
/* BUILD 2065 Lantern regression locks (owner PC verdict:
 * "Lantern connected before, now only errors"). The 2064
 * proof false-failed working tunnels systematically:
 *  A no direct baseline (vendors filtered/unreachable
 *    direct) -> L-10 fail + disconnect;
 *  B direct IPv6 absent, tunnel exit dual-stack ->
 *    M-2R2 unbaselined-family fail, unfixable by retry;
 *  C daemon already connected at entry -> baseline read
 *    through the tunnel, exit == baseline read as direct.
 * Fix: explicit per-family vendors (api6.ipify.org) with a
 * .probed stamp + adapter-counter proof lane that never
 * overrides positive direct evidence.
 * Run: node electron/tools/build2065-lan-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
const ctrl = fs.readFileSync(path.join(ROOT, 'renderer/controllers.js'), 'utf8');
const vStart = ctrl.indexOf('function normalizeExitIp');
const vEnd = ctrl.indexOf('async function systemExitIps', vStart);
check('verdict extractable', vStart >= 0 && vEnd > vStart);
const verdict = eval(ctrl.slice(vStart, vEnd) + ';lanternProofVerdict');
const B4 = '203.0.113.7', E4 = '198.51.100.9', E6 = '2001:db8::2';

/* --- Mode A: no baseline, counter lane --- */
check('A no baseline + adapter delta -> pass (working tunnel, filtered direct)',
  verdict({ fetchOk: true, baselineIps: { probed: [4, 6] },
    exitIps: { 4: E4 }, adapterDeltaBytes: 9000 }).ok === true);
check('A NEG no baseline + tiny delta -> fail (fetch went direct, TUN idle)',
  verdict({ fetchOk: true, baselineIps: { probed: [4, 6] },
    exitIps: { 4: E4 }, adapterDeltaBytes: 120 }).ok === false);
check('A NEG no baseline + no counter evidence -> fail by name (L-10 kept)',
  verdict({ fetchOk: true, baselineIps: {}, exitIps: { 4: E4 },
    adapterDeltaBytes: null }).ok === false &&
  /direct exit IP could not be read/.test(verdict({ fetchOk: true,
    baselineIps: {}, exitIps: { 4: E4 } }).reason));
check('A boundary delta 2047 fails, 2048 passes',
  verdict({ fetchOk: true, baselineIps: {}, exitIps: { 4: E4 },
    adapterDeltaBytes: 2047 }).ok === false &&
  verdict({ fetchOk: true, baselineIps: {}, exitIps: { 4: E4 },
    adapterDeltaBytes: 2048 }).ok === true);

/* --- Mode B: unbaselined family --- */
check('B v6 probed-unreachable direct + v4 changed + v6 exit -> pass',
  verdict({ fetchOk: true, baselineIps: { 4: B4, probed: [4, 6] },
    exitIps: { 4: E4, 6: E6 } }).ok === true);
check('B mirror v4 probed-unreachable + v6 changed + v4 exit -> pass',
  verdict({ fetchOk: true, baselineIps: { 6: '2001:db8::1', probed: [4, 6] },
    exitIps: { 6: E6, 4: E4 } }).ok === true);
check('B NEG unbaselined NOT probed, no counter -> fail (M-2R2 preserved)',
  verdict({ fetchOk: true, baselineIps: { 4: B4 },
    exitIps: { 4: E4, 6: E6 } }).ok === false &&
  /no IPv6 baseline/.test(verdict({ fetchOk: true, baselineIps: { 4: B4 },
    exitIps: { 4: E4, 6: E6 } }).reason));
check('B unbaselined not probed + counter delta -> pass',
  verdict({ fetchOk: true, baselineIps: { 4: B4 },
    exitIps: { 4: E4, 6: E6 }, adapterDeltaBytes: 5000 }).ok === true);

/* --- Honesty negative controls: counter never launders --- */
check('NEG unchanged paired exit + huge counter -> fail (direct evidence wins)',
  verdict({ fetchOk: true, baselineIps: { 4: B4, probed: [4, 6] },
    exitIps: { 4: B4 }, adapterDeltaBytes: 999999 }).ok === false &&
  /did not change/.test(verdict({ fetchOk: true, baselineIps: { 4: B4 },
    exitIps: { 4: B4 }, adapterDeltaBytes: 999999 }).reason));
check('NEG one family changed, other unchanged + counter -> fail',
  verdict({ fetchOk: true,
    baselineIps: { 4: B4, 6: '2001:db8::1', probed: [4, 6] },
    exitIps: { 4: E4, 6: '2001:db8::1' },
    adapterDeltaBytes: 999999 }).ok === false);
check('NEG fetch failed + counter -> fail',
  verdict({ fetchOk: false, baselineIps: {}, exitIps: { 4: E4 },
    adapterDeltaBytes: 999999 }).ok === false);
check('NEG no exit read + counter -> fail',
  verdict({ fetchOk: true, baselineIps: {}, exitIps: {},
    adapterDeltaBytes: 999999 }).ok === false);
check('family split + counter -> pass; without -> fail unverified',
  verdict({ fetchOk: true, baselineIps: { 6: '2001:db8::1' },
    exitIps: { 4: E4 }, adapterDeltaBytes: 5000 }).ok === true &&
  verdict({ fetchOk: true, baselineIps: { 6: '2001:db8::1' },
    exitIps: { 4: E4 } }).ok === false);

/* --- Wiring tripwires --- */
check('C already-connected entry discards through-tunnel baseline',
  ctrl.includes("const entryWord = await this._statusWord().catch(() => '');") &&
  ctrl.includes("if (entryWord === 'connected') baselineIps = { probed: [4, 6] };"));
check('counter lane brackets the proof fetch (before -> fetch -> after -> verdict)',
  (() => {
    const i = ctrl.indexOf('const statsBefore');
    const j = ctrl.indexOf('const exitIps = await systemExitIps(12000);', i);
    const k = ctrl.indexOf('const statsAfter', j);
    const m = ctrl.indexOf('adapterDeltaBytes });', k);
    return i >= 0 && j > i && k > j && m > k &&
      ctrl.includes('statsAfter.interfaceIndex === statsBefore.interfaceIndex');
  })());
check('Connected still stamped only after proof; proof failure still disconnects',
  ctrl.indexOf("engineState.set('lantern', 'Connected')") >
    ctrl.indexOf('await this._trafficProof(baselineIps, gen)') &&
  ctrl.includes("await this.call('POST', '/vpn/disconnect', {}).catch(() => null);"));

/* --- systemExitIps: api6 + probed (real code) --- */
(async () => {
  const sStart = ctrl.indexOf('async function systemExitIps');
  const sEnd = ctrl.indexOf('const LANTERN_CONNECT_BUDGET_MS', sStart);
  const calls = [];
  let answers = {};
  const sandbox = {
    console,
    EXIT_IP_TRACE_URL: 'https://www.cloudflare.com/cdn-cgi/trace',
    EXIT_IP_FALLBACK_URL: 'https://api.ipify.org',
    sleep: () => new Promise(r => setTimeout(r, 1)),
    apiPost: async (url, body) => { calls.push(body.url); return answers[body.url] || null; },
  };
  vm.createContext(sandbox);
  const nEnd = ctrl.indexOf('function lanternProofVerdict', vStart);
  vm.runInContext(ctrl.slice(vStart, nEnd), sandbox, { filename: 'normalizeExitIp.js' });
  vm.runInContext(ctrl.slice(sStart, sEnd), sandbox, { filename: 'systemExitIps.js' });
  const systemExitIps = sandbox.systemExitIps;
  const TRACE = 'https://www.cloudflare.com/cdn-cgi/trace';
  const IPIFY = 'https://api.ipify.org';
  const API6 = 'https://api6.ipify.org';

  calls.length = 0;
  answers = { [TRACE]: { ok: false }, [IPIFY]: { ok: true, text: B4 + '\n' },
    [API6]: { ok: false } };
  const direct = await systemExitIps(6000);
  check('direct v4-only: api6 asked, v6 absent, probed=[4,6] stamped',
    calls.includes(API6) && direct[4] === B4 && !direct[6] &&
    JSON.stringify(direct.probed) === '[4,6]', JSON.stringify(direct));
  answers = { [TRACE]: { ok: false }, [IPIFY]: { ok: true, text: E4 + '\n' },
    [API6]: { ok: true, text: E6 + '\n' } };
  const exit = await systemExitIps(6000);
  check('tunnel dual-stack exit learned per family; verdict passes mode B end-to-end',
    exit[4] === E4 && exit[6] === E6 &&
    verdict({ fetchOk: true, baselineIps: direct, exitIps: exit }).ok === true);
  answers = { [TRACE]: { ok: false }, [IPIFY]: { ok: false }, [API6]: { ok: false } };
  const none = await systemExitIps(6000);
  check('all vendors filtered direct: {} + probed (counter lane decides)',
    !none[4] && !none[6] && JSON.stringify(none.probed) === '[4,6]');

  console.log('\nbuild2065-lan: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})();
