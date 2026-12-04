'use strict';
/* BUILD 2055 (WS3, P-1, re-scoped) — killswitch host stub suite.
 *
 * Proves the HOST half of the kill switch with the seams
 * stubbed (integration.js's deps + tun-manager's pure helpers
 * + killswitch-helper's execFile seam):
 *   A. killswitch.arm {engine:'v2ray'} hands the helper seam
 *      the verb 'arm' with the TunManager's CURRENT ifIndex
 *      and the program list [xray.exe] — the engine core exe
 *      ONLY (the retired ember-service exe is gone);
 *   B. killswitch.arm {engine:'mozilla'} resolves the adapter
 *      named "Firefox VPN" from a fake if-table and hands
 *      over [firefox-vpn-core.exe];
 *   C. killswitch.arm {engine:'openvpn'} resolves the
 *      openvpn-manager's fixed adapter name the same way;
 *   D. an unknown engine, a v2ray session with no reported
 *      index, and a mozilla arm with no such adapter each
 *      reject with a NAMED killswitch error and the helper is
 *      NEVER run (no guessed index, no silent no-op);
 *   E. killswitch.disarm / killswitch.state hand the bare
 *      verb to the helper seam (no target);
 *   F. with no killswitchRun wired, every killswitch verb
 *      rejects with the named not-wired error;
 *   G. tun-manager's pure helpers: parseIfRow reads a fixture
 *      MIB_IF_ROW2 buffer; findAdapterIndex matches alias and
 *      description case-insensitively and returns 0 on a miss;
 *   H. killswitch-helper itself, driven with a fake execFile:
 *      arm's argv shape (repeated --program), disarm/state
 *      argv, the default exe path from the core-paths root,
 *      the stdout JSON line parsed and resolved, an exit-1
 *      run's stderr text surfacing VERBATIM as the rejection,
 *      and the timeout path naming the bound.
 * The helper's Go half (argv, validation sentinels, WFP
 * rules) is proven by the Go suites (cmd/ember-killswitch,
 * internal/wfp) and the tier-(b) real-helper leg; this suite
 * never touches WFP. */
const path = require('path');

let checks = 0, failures = 0;
function ok(cond, label, extra) {
  checks++;
  if (cond) console.log('  ok ' + checks + ' - ' + label);
  else { failures++; console.log('  NOT OK ' + checks + ' - ' + label + (extra ? ' :: ' + extra : '')); }
}

const electronDir = path.join(__dirname, '..');
const { createSvcRouter, resolveKillSwitchTarget, MOZILLA_ADAPTER_NAME,
  KILLSWITCH_NO_HELPER_REASON } = require(path.join(electronDir, 'host', 'integration'));
const { createCorePaths } = require(path.join(electronDir, 'host', 'core-paths'));
const { createKillswitchRun, killswitchExePath, KILLSWITCH_TIMEOUT_MS } =
  require(path.join(electronDir, 'host', 'killswitch-helper'));
const { findAdapterIndex, parseIfRow } = require(path.join(electronDir, 'host', 'tun-manager'));
const { ADAPTER_NAME: OPENVPN_ADAPTER_NAME } = require(path.join(electronDir, 'host', 'openvpn-manager'));

const corePaths = createCorePaths(path.join(path.sep, 'ember-root'));
const HELPER_EXE = path.join(corePaths.root, 'core', 'ember-killswitch.exe');

const FAKE_TABLE = [
  { index: 3, alias: 'Ethernet', description: 'Realtek PCIe GbE' },
  { index: 11, alias: 'Firefox VPN', description: 'Wintun Userspace Tunnel' },
  { index: 17, alias: 'Local Area Connection', description: 'Ralysnd Ember OpenVPN' },
];

function makeRouter(overrides) {
  const o = overrides || {};
  const calls = [];
  const killswitchRun = o.noHelper ? undefined : async (verb, target) => {
    calls.push({ verb, target });
    if (verb === 'state') return { armed: true, interfaceIndex: 11 };
    if (verb === 'disarm') return { armed: false };
    return { armed: true, interfaceIndex: target.interfaceIndex };
  };
  const call = createSvcRouter({
    managers: { tun: { ifIndex: o.tunIndex != null ? o.tunIndex : 23 } },
    corePaths,
    killswitchRun,
    ifTable: () => (o.table || FAKE_TABLE),
  });
  return { call, calls };
}

async function expectReject(promise, re, label) {
  try {
    await promise;
    ok(false, label, 'resolved instead of rejecting');
  } catch (e) {
    ok(re.test(String((e && e.message) || e)), label, String((e && e.message) || e));
  }
}

/* A fake child_process.execFile: records (file, args,
 * options) and answers from the scripted reply. */
function fakeExecFile(reply) {
  const seen = [];
  const impl = (file, args, options, cb) => {
    seen.push({ file, args, options });
    const r = reply(file, args);
    cb(r.err || null, r.stdout || '', r.stderr || '');
  };
  return { impl, seen };
}

(async () => {
  /* A — v2ray: the tun-manager's tracked index. */
  {
    const { call, calls } = makeRouter();
    const res = await call('killswitch.arm', { engine: 'v2ray' });
    ok(calls.length === 1 && calls[0].verb === 'arm', 'A: v2ray arm handed to the helper seam once, as verb "arm"');
    ok(calls[0].target.interfaceIndex === 23, 'A: interfaceIndex is the tun-manager ifIndex (23)', JSON.stringify(calls[0].target));
    ok(JSON.stringify(calls[0].target.programs) === JSON.stringify([corePaths.path('xray')]),
      'A: programs are [xray.exe] only — no service exe', JSON.stringify(calls[0].target.programs));
    ok(res && res.armed === true && res.interfaceIndex === 23, 'A: the helper result is returned verbatim');
  }
  /* B — mozilla: the "Firefox VPN" adapter from the table. */
  {
    const { call, calls } = makeRouter();
    await call('killswitch.arm', { engine: 'mozilla' });
    ok(calls.length === 1 && calls[0].target.interfaceIndex === 11,
      'B: mozilla arm resolved "Firefox VPN" to index 11', JSON.stringify(calls[0] && calls[0].target));
    ok(JSON.stringify(calls[0].target.programs) === JSON.stringify([corePaths.path('mozillaCore')]),
      'B: programs are [firefox-vpn-core.exe] only');
    ok(MOZILLA_ADAPTER_NAME === 'Firefox VPN', 'B: the mozilla adapter name is the core\'s AdapterName');
  }
  /* C — openvpn: the fixed adapter name, matched by description. */
  {
    const { call, calls } = makeRouter();
    await call('killswitch.arm', { engine: 'openvpn' });
    ok(calls.length === 1 && calls[0].target.interfaceIndex === 17,
      'C: openvpn arm resolved its adapter to index 17', JSON.stringify(calls[0] && calls[0].target));
    ok(JSON.stringify(calls[0].target.programs) === JSON.stringify([corePaths.path('openvpn')]),
      'C: programs are [openvpn.exe] only');
    ok(OPENVPN_ADAPTER_NAME === 'Ralysnd Ember OpenVPN', 'C: the name comes from openvpn-manager ADAPTER_NAME');
  }
  /* D — named refusals; the helper is never run. */
  {
    const { call, calls } = makeRouter();
    await expectReject(call('killswitch.arm', { engine: 'warp' }),
      /killswitch: unknown engine "warp"/, 'D: an unknown engine refuses by name');
    await expectReject(call('killswitch.arm', {}),
      /killswitch: unknown engine/, 'D: a missing engine refuses by name');
    ok(calls.length === 0, 'D: refused arms never reach the helper');
  }
  {
    const { call, calls } = makeRouter({ tunIndex: 0 });
    await expectReject(call('killswitch.arm', { engine: 'v2ray' }),
      /killswitch: cannot arm for engine "v2ray"/, 'D: v2ray with no reported index refuses by name');
    ok(calls.length === 0, 'D: the no-index refusal never reaches the helper');
  }
  {
    const { call, calls } = makeRouter({ table: [{ index: 3, alias: 'Ethernet', description: 'x' }] });
    await expectReject(call('killswitch.arm', { engine: 'mozilla' }),
      /killswitch: cannot arm for engine "mozilla": no adapter named "Firefox VPN"/,
      'D: mozilla with no such adapter refuses by name');
    ok(calls.length === 0, 'D: the no-adapter refusal never reaches the helper');
  }
  /* E — disarm/state: the bare verb, no target. */
  {
    const { call, calls } = makeRouter();
    const st = await call('killswitch.state', {});
    ok(calls.length === 1 && calls[0].verb === 'state' && calls[0].target === undefined &&
      st.armed === true && st.interfaceIndex === 11,
      'E: state hands the bare verb through and returns the helper shape');
    const dis = await call('killswitch.disarm', {});
    ok(calls.length === 2 && calls[1].verb === 'disarm' && calls[1].target === undefined && dis.armed === false,
      'E: disarm hands the bare verb through');
  }
  /* F — no helper wired: named, never silent. */
  {
    const { call } = makeRouter({ noHelper: true });
    await expectReject(call('killswitch.state', {}),
      new RegExp(KILLSWITCH_NO_HELPER_REASON.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      'F: no killswitchRun wired → the named not-wired error');
    ok(KILLSWITCH_NO_HELPER_REASON === 'killswitch: the kill switch helper is not wired in this build',
      'F: the not-wired reason names the helper seam');
  }
  /* G — tun-manager's pure helpers. */
  {
    const row = Buffer.alloc(1368);
    row.writeUInt32LE(42, 8);
    const writeName = (off, s) => { for (let i = 0; i < s.length; i++) row.writeUInt16LE(s.charCodeAt(i), off + i * 2); };
    writeName(28, 'Firefox VPN');
    writeName(542, 'Wintun Userspace Tunnel');
    const parsed = parseIfRow(row);
    ok(parsed && parsed.index === 42 && parsed.alias === 'Firefox VPN' && parsed.description === 'Wintun Userspace Tunnel',
      'G: parseIfRow reads index/alias/description from a fixture MIB_IF_ROW2', JSON.stringify(parsed));
    ok(parseIfRow(Buffer.alloc(100)) === null, 'G: parseIfRow refuses a short buffer');
    ok(findAdapterIndex(FAKE_TABLE, 'firefox vpn') === 11, 'G: findAdapterIndex matches the alias case-insensitively');
    ok(findAdapterIndex(FAKE_TABLE, 'Ralysnd Ember OpenVPN') === 17, 'G: findAdapterIndex matches the description');
    ok(findAdapterIndex(FAKE_TABLE, 'No Such Adapter') === 0, 'G: findAdapterIndex returns 0 on a miss');
    ok(findAdapterIndex([], 'Firefox VPN') === 0, 'G: findAdapterIndex on an empty table is 0');
    /* The resolver is also directly drivable (the renderer's
     * later wiring and future suites use the same seam). */
    const t = resolveKillSwitchTarget('mozilla', {
      tunManager: { ifIndex: 0 }, ifTable: () => FAKE_TABLE, corePaths,
    });
    ok(t.interfaceIndex === 11 && t.programs.length === 1 && t.programs[0] === corePaths.path('mozillaCore'),
      'G: resolveKillSwitchTarget works standalone, programs = [engine exe] only');
  }
  /* H — the helper seam itself, over a fake execFile. */
  {
    const { impl, seen } = fakeExecFile(() => ({ stdout: '{"armed":true,"interfaceIndex":11}\n' }));
    const run = createKillswitchRun({ corePaths, execFileImpl: impl });
    const res = await run('arm', { interfaceIndex: 11, programs: ['C:\\ember\\xray.exe', 'C:\\ember\\sing-box.exe'] });
    ok(seen.length === 1 && seen[0].file === HELPER_EXE,
      'H: the default exe path is <root>\\core\\ember-killswitch.exe', seen[0] && seen[0].file);
    ok(killswitchExePath(corePaths) === HELPER_EXE, 'H: killswitchExePath builds the same path from the core-paths root');
    ok(JSON.stringify(seen[0].args) === JSON.stringify(
      ['arm', '--ifindex', '11', '--program', 'C:\\ember\\xray.exe', '--program', 'C:\\ember\\sing-box.exe']),
      'H: arm argv is the verb + --ifindex + one --program per program', JSON.stringify(seen[0].args));
    ok(seen[0].options && seen[0].options.timeout === KILLSWITCH_TIMEOUT_MS,
      'H: the run is bounded by the named timeout');
    ok(res && res.armed === true && res.interfaceIndex === 11, 'H: the stdout JSON line is parsed and resolved');
  }
  {
    const { impl, seen } = fakeExecFile((file, args) => ({
      stdout: args[0] === 'state' ? '{"armed":false,"interfaceIndex":0}\n' : '{"armed":false}\n',
    }));
    const run = createKillswitchRun({ exePath: 'X:\\bin\\ember-killswitch.exe', execFileImpl: impl });
    const st = await run('state');
    ok(seen[0].file === 'X:\\bin\\ember-killswitch.exe' && JSON.stringify(seen[0].args) === '["state"]',
      'H: state runs the explicit exePath with the bare verb argv');
    ok(st.armed === false && st.interfaceIndex === 0, 'H: state result resolves verbatim');
    await run('disarm');
    ok(JSON.stringify(seen[1].args) === '["disarm"]', 'H: disarm argv is the bare verb');
  }
  {
    /* Exit 1: the helper's stderr text IS the rejection. */
    const sentinel = 'killswitch: programs must name at least one executable allowed physical egress';
    const { impl } = fakeExecFile(() => ({
      err: Object.assign(new Error('Command failed: ember-killswitch.exe arm'), { code: 1 }),
      stderr: sentinel + '\n',
    }));
    const run = createKillswitchRun({ exePath: 'X:\\k.exe', execFileImpl: impl });
    let msg = null;
    try { await run('arm', { interfaceIndex: 3, programs: [] }); } catch (e) { msg = String((e && e.message) || e); }
    ok(msg === sentinel, 'H: an exit-1 run rejects with the helper stderr text verbatim', JSON.stringify(msg));
  }
  {
    /* Timeout: execFile kills the child; with no stderr the
     * rejection names the timeout bound instead. */
    const { impl, seen } = fakeExecFile(() => ({
      err: Object.assign(new Error('Command failed: ember-killswitch.exe state'), { killed: true, signal: 'SIGTERM' }),
      stderr: '',
    }));
    const run = createKillswitchRun({ exePath: 'X:\\k.exe', execFileImpl: impl, timeoutMs: 1234 });
    let msg = null;
    try { await run('state'); } catch (e) { msg = String((e && e.message) || e); }
    ok(seen[0].options.timeout === 1234, 'H: a configured timeoutMs reaches execFile options');
    ok(/timed out after 1234 ms/.test(msg || ''), 'H: the timeout path rejects naming the bound', JSON.stringify(msg));
  }
  {
    /* An unknown verb never spawns anything. */
    const { impl, seen } = fakeExecFile(() => ({ stdout: '{}\n' }));
    const run = createKillswitchRun({ exePath: 'X:\\k.exe', execFileImpl: impl });
    await expectReject(run('bogus'), /killswitch: unknown verb "bogus"/, 'H: an unknown verb refuses by name');
    ok(seen.length === 0, 'H: the unknown verb never spawns the helper');
  }

  console.log(failures === 0
    ? 'repair2055-killswitch-host: ALL ' + checks + ' CHECKS PASS'
    : 'repair2055-killswitch-host: ' + failures + ' OF ' + checks + ' CHECKS FAILED');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('suite crashed:', e); process.exit(1); });
