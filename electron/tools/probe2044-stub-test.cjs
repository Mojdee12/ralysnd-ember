'use strict';
/* probe2044 stub test (BUILD 2044 regression lock): node, no
 * framework. Loads the REAL renderer/controllers.js under a
 * window stub (the capture-mode-stub-test.cjs shape) and locks:
 *
 *  1. waitProcRunning dwell: a child that reports running for
 *     300 ms and then exits (code 2) — the bare-ConsoleClient
 *     shape — is rejected AT the proc step with its exit code;
 *     a child that stays running is accepted only after the
 *     >= 1.5 s dwell.
 *  2. buildPsiphonConfig: the MLM base-attempt shape (identity
 *     set, ports matching ENGINE_CFG.psiphon, base64 URL lists,
 *     data-root passthrough).
 *  3. PsiphonEngine.start: stages via ember:stagePsiphon and
 *     spawns with ['-config', cfg, '-serverList', list] — never
 *     bare.
 *  4. MozillaController.start: prepares the data dir and spawns
 *     ['-app', '-data-dir', dir] — never bare.
 *  5. WarpEngine aether pick: registration ladder first (when no
 *     identity is recorded), then a start carrying the full
 *     AETHER_* env with SOCKS 20810 and the TUN skip for
 *     aether.exe.
 *
 * Run: node electron/tools/probe2044-stub-test.cjs
 * Exit code is the gate: 0 = all green. */
const fs = require('fs');
const path = require('path');

const rendererDir = path.join(__dirname, '..', 'renderer');

let fails = 0, count = 0;
const ok = (cond, name) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name);
  if (!cond) fails++;
};

(async () => {
  const calls = [];
  let procStateFn = () => ({ running: true });
  global.window = {
    __appRoot: 'C:\\fixture',
    __emberSettings: {},
    ember: {
      call: async (method, params) => {
        calls.push({ method, params });
        if (method === 'proc.state') return procStateFn(params);
        if (method === 'tun.state') return { state: 'up' };
        return {};
      },
      fetchText: async () => ({ ok: false, text: '' }),
      tcpPing: async () => ({ ok: true }),
      onEvent: () => {},
      meta: async () => ({ version: 'stub', userData: 'C:\\fixture\\ud' }),
      store: { get: async () => null, set: async () => {} },
      prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\fixture\\ud' }),
      stagePsiphon: async text => {
        calls.push({ method: 'ember:stagePsiphon', params: { text } });
        return { ok: true, dataDir: 'C:\\fixture\\ud\\psiphon',
          configPath: 'C:\\fixture\\ud\\psiphon\\psiphon.config',
          serverListPath: 'C:\\fixture\\ud\\psiphon\\server_entries.txt' };
      },
    },
  };
  eval(fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8'));
  const EC = global.window.EmberControllers;
  ok(!!EC && typeof EC.waitProcRunning === 'function' && typeof EC.buildPsiphonConfig === 'function',
    'controllers load under the stub; waitProcRunning + buildPsiphonConfig exported');

  // ---- 1a. dwell: fast-dying child fails at the proc step ----
  const t0 = Date.now();
  procStateFn = () => (Date.now() - t0 > 300 ? { running: false, exitCode: 2 } : { running: true });
  let raceErr = null;
  try { await EC.waitProcRunning('psiphon', 8000); } catch (e) { raceErr = e; }
  ok(!!raceErr && /exited during start \(code 2\)/.test(raceErr.message),
    'dwell: child dying at 300 ms rejects with "exited during start (code 2)"' +
    (raceErr ? '' : ' (no error thrown)'));

  // ---- 1b. dwell: sustained running accepted only after it ----
  procStateFn = () => ({ running: true });
  const t1 = Date.now();
  await EC.waitProcRunning('psiphon', 8000);
  ok(Date.now() - t1 >= 1500, 'dwell: sustained running accepted after >= 1500 ms (took ' + (Date.now() - t1) + ' ms)');

  // ---- 2. buildPsiphonConfig shape ----
  const cfg = EC.buildPsiphonConfig('C:\\fixture\\ud\\psiphon', 10811);
  ok(cfg.LocalSocksProxyPort === 10811 && cfg.LocalHttpProxyPort === 11811,
    'psiphon config: SOCKS port = ENGINE_CFG.psiphon.socksPort (10811), HTTP 11811');
  ok(cfg.ClientVersion === '1' && cfg.PropagationChannelId === 'FFFFFFFFFFFFFFFF' &&
     cfg.SponsorId === '1111111111111111', 'psiphon config: MLM identity set (version/channel/sponsor)');
  ok(typeof cfg.RemoteServerListSignaturePublicKey === 'string' &&
     cfg.RemoteServerListSignaturePublicKey.length === 732 &&
     cfg.ServerEntrySignaturePublicKey === EC.PSIPHON_MLM.serverEntrySignaturePublicKey &&
     cfg.ExchangeObfuscationKey === EC.PSIPHON_MLM.exchangeObfuscationKey,
    'psiphon config: signature/exchange keys carried verbatim');
  ok(Buffer.from(cfg.RemoteServerListURLs[0].URL, 'base64').toString() ===
     'https://s3.amazonaws.com/psiphon/web/iohq-waa4-q4dt/server_list_compressed' &&
     cfg.RemoteServerListURLs[0].OnlyAfterAttempts === 0,
    'psiphon config: remote server list URLs are base64(url) in the core shape');
  ok(cfg.DataRootDirectory === 'C:\\fixture\\ud\\psiphon' && cfg.DataDirectory === cfg.DataRootDirectory &&
     /psiphon_osl$/.test(cfg.ObfuscatedServerListDownloadDirectory),
    'psiphon config: data root + OSL dir follow the data dir');

  // ---- 3. PsiphonEngine.start spawns with -config/-serverList ----
  calls.length = 0;
  const psi = EC.controllers.psiphon;
  psi.running = false; psi.tunRaised = false;
  await psi.start(undefined, undefined, { proxyMode: true });
  const psiStart = calls.find(c => c.method === 'proc.start' && c.params.name === 'psiphon');
  ok(!!psiStart, 'psiphon: proc.start issued');
  ok(psiStart && JSON.stringify(psiStart.params.args) ===
     JSON.stringify(['-config', 'C:\\fixture\\ud\\psiphon\\psiphon.config', '-serverList', 'C:\\fixture\\ud\\psiphon\\server_entries.txt']),
    'psiphon: spawned with -config <file> -serverList <file>, never bare');
  const staged = calls.find(c => c.method === 'ember:stagePsiphon');
  ok(!!staged && /"LocalSocksProxyPort": 10811/.test(staged.params.text),
    'psiphon: staged config text carries the SOCKS port');
  ok(EC.engineState.get('psiphon') === 'Connected', 'psiphon: Connected earned through the proofs');
  await psi.stop();

  // ---- 4. MozillaController.start spawns -app -data-dir ----
  calls.length = 0;
  const moz = EC.controllers.mozilla;
  moz.running = false; moz.tunRaised = false;
  await moz.start([], null, { proxyMode: true });
  const mozStart = calls.find(c => c.method === 'proc.start' && c.params.name === 'mozilla');
  ok(mozStart && JSON.stringify(mozStart.params.args) ===
     JSON.stringify(['-app', '-data-dir', 'C:\\fixture\\ud']),
    'mozilla: spawned with -app -data-dir <userData>, never bare');
  await moz.stop();

  // ---- 5. Aether: registration ladder + env-carried start ----
  global.window.__emberSettings = { emberwarpEngine: 'aether' };
  global.window.ember.store = {
    get: async () => null, // no identity recorded -> registration must run
    set: async () => {},
  };
  procStateFn = params => (params && params.name === 'aether-register'
    ? { running: false, exitCode: 0 } : { running: true });
  calls.length = 0;
  const ew = EC.controllers.emberwarp;
  ew.running = false; ew.tunRaised = false;
  await ew.start([], null, {});
  const reg = calls.find(c => c.method === 'proc.start' && c.params.name === 'aether-register');
  ok(!!reg && reg.params.args[0] === '--register' && reg.params.args[1] === 'masque' &&
     reg.params.args.includes('--ech') && reg.params.args.includes('udp://1.1.1.1'),
    'aether: registration ladder runs first (masque, first ECH rung udp)');
  const aStart = calls.find(c => c.method === 'proc.start' && c.params.name === 'aether');
  ok(!!aStart && aStart.params.env && aStart.params.env.AETHER_SOCKS === '127.0.0.1:20810' &&
     aStart.params.env.AETHER_PROTOCOL === 'masque' && /aether\.toml$/.test(aStart.params.env.AETHER_CONFIG) &&
     /aether-ralysnd$/.test(aStart.params.env.HOME || ''),
    'aether: start carries the AETHER_* env (SOCKS 20810, identity dir as HOME)');
  const tun = calls.find(c => c.method === 'tun.start' && c.params.name === 'aether');
  ok(!!tun && tun.params.socksPort === 20810 && JSON.stringify(tun.params.skip) === JSON.stringify(['aether.exe']),
    'aether: TUN raised on 20810 with aether.exe skipped');
  ok(EC.engineState.get('emberwarp') === 'Connected', 'aether: Connected earned through the proofs');
  await ew.stop();

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
