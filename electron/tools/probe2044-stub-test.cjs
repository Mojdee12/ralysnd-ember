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
 *     bare. BUILD 2047 (item 8): 'Connected' additionally needs
 *     the honesty gate — the stub feeds a Tunnels notice
 *     (count 1) and a succeeding speedTest fetch; without them
 *     the start would now fail honestly instead of connecting.
 *  4. MozillaController.start: prepares the data dir and spawns
 *     ['-app', '-data-dir', dir] — never bare.
 *  5. WarpEngine aether pick: registration ladder first (when no
 *     identity is recorded), then a start carrying the full
 *     AETHER_* env with SOCKS 20810 and the TUN skip for
 *     aether.exe.
 *  6. FIX ROUND 1 (M2): MozillaController.sessionLink rides a
 *     403 from /api/session/link (stale local token, cold start)
 *     and completes when the retry succeeds; a non-retryable
 *     error still throws on the first attempt.
 *  7. FIX ROUND 1 (M1b): a recorded aetherRegistered flag whose
 *     identity file is GONE re-registers (flag cleared first);
 *     flag + identity present skips the ladder.
 *  8. FIX ROUND 1 (H3): showEmergencyAlternatives (extracted from
 *     the real app.js) — an unrelated dialog open -> exactly one
 *     notice, the sticky bar (showSvcError), no dialog appended;
 *     no dialog open -> the alternatives dialog (own marker) and
 *     no bar; alternatives already open -> nothing new.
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
      // BUILD 2048 (S-4): the EmberWarp TUN-mode proof fetches the
      // speed URL through the raised tunnel (OS-routed); the fixture
      // answers that one URL and keeps failing the traffic poller's.
      fetchText: async url => (typeof url === 'string' && url.startsWith('https://speed.cloudflare.com/')
        ? { ok: true, text: '' } : { ok: false, text: '' }),
      tcpPing: async () => ({ ok: true }),
      /* BUILD 2049: URL-aware for the D6 Aether data probe
       * (generate_204 / 64 KiB download / echo / trace shapes);
       * every other URL keeps the fixture's plain success. */
      speedTest: async opts => {
        const url = String((opts && opts.url) || '');
        if (/generate_204/.test(url)) return { ok: true, status: 204, bytes: 0, ms: 1 };
        if (/__down\?bytes=/.test(url)) return { ok: true, status: 200, bytes: 65536, ms: 1 };
        if (url.includes('/post')) return { ok: true, status: 200, bytes: 10, ms: 1, text: String((opts && opts.body) || '') };
        if (/cdn-cgi\/trace/.test(url)) return { ok: true, status: 200, bytes: 60, ms: 1, text: 'fl=1\nwarp=on\n' };
        return { ok: true, bytes: 1000, ms: 5 };
      },
      /* BUILD 2049 (D4): identity existence mirrors §7's dynamic
       * shape — absent until a register spawn has actually run. */
      aetherIdentityExists: async () =>
        calls.some(c => c.method === 'proc.start' && c.params.name === 'aether-register'),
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
  eval(fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n'));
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
  // BUILD 2047 (item 8): the core reports its tunnel via notices
  // while the gate polls — feed count=1 shortly after start.
  const psiStartPromise = psi.start(undefined, undefined, { proxyMode: true });
  setTimeout(() => psi.onOutput('{"noticeType":"Tunnels","data":{"count":1}}'), 150);
  await psiStartPromise;
  const psiStart = calls.find(c => c.method === 'proc.start' && c.params.name === 'psiphon');
  ok(!!psiStart, 'psiphon: proc.start issued');
  ok(psiStart && JSON.stringify(psiStart.params.args) ===
     JSON.stringify(['-config', 'C:\\fixture\\ud\\psiphon\\psiphon.config', '-serverList', 'C:\\fixture\\ud\\psiphon\\server_entries.txt']),
    'psiphon: spawned with -config <file> -serverList <file>, never bare');
  const staged = calls.find(c => c.method === 'ember:stagePsiphon');
  ok(!!staged && /"LocalSocksProxyPort": 10811/.test(staged.params.text),
    'psiphon: staged config text carries the SOCKS port');
  ok(EC.engineState.get('psiphon') === 'Connected', 'psiphon: Connected earned through the proofs');
  ok(psi.tunnelCount === 1, 'psiphon: the honesty gate consumed the Tunnels notice (count 1)');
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
  // BUILD 2048: the aether face now proves its tunnel from the core's
  // own stage lines before Connected (Android contract) — feed the
  // core's connected-stage line once the aether spawn itself lands
  // (the registration ladder runs first, so a fixed delay would
  // arrive before the stage tracker exists), mirroring the §3
  // Psiphon Tunnels-notice precedent above.
  const ewStartPromise = ew.start([], null, {});
  const feedTimer = setInterval(() => {
    if (calls.some(c => c.method === 'proc.start' && c.params.name === 'aether')) {
      clearInterval(feedTimer);
      ew.onOutput('socks5 listening on 127.0.0.1:20810');
    }
  }, 25);
  await ewStartPromise;
  clearInterval(feedTimer);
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

  // ---- 6. FIX ROUND 1 (M2): sessionLink rides a 403, then succeeds ----
  let linkCalls = 0;
  global.window.ember.httpLocal = async () => {
    linkCalls++;
    if (linkCalls === 1) {
      return { status: 403, json: { error: 'only the app on this device can make a sign-in link' }, text: '' };
    }
    return { status: 200, json: { path: '/app/login/abc123' }, text: '' };
  };
  const link = await moz.sessionLink();
  ok(link === 'http://127.0.0.1:10820/app/login/abc123' && linkCalls === 2,
    'mozilla sessionLink: 403 (stale token) retried within the window, sign-in completes');
  linkCalls = 0;
  global.window.ember.httpLocal = async () => {
    linkCalls++;
    return { status: 500, json: { error: 'boom' }, text: '' };
  };
  let linkErr = null;
  try { await moz.sessionLink(); } catch (e) { linkErr = e; }
  ok(!!linkErr && linkCalls === 1,
    'mozilla sessionLink: a non-retryable dashboard error still throws on the first attempt');

  // ---- 7. FIX ROUND 1 (M1b): stale aetherRegistered flag re-registers ----
  await ew.stop();
  const storeSets = [];
  global.window.ember.store = {
    get: async k => (k === 'aetherRegistered' ? true : null),
    set: async (k, v) => { storeSets.push([k, v]); },
  };
  // BUILD 2048: the ladder now validates the identity AFTER each rung
  // (Dart host contract), so "identity file gone" must flip to present
  // once a register spawn has actually run; and every start needs the
  // core's connected-stage line fed on the aether spawn (as §5).
  global.window.ember.aetherIdentityExists = async () =>
    calls.some(c => c.method === 'proc.start' && c.params.name === 'aether-register');
  procStateFn = params => (params && params.name === 'aether-register'
    ? { running: false, exitCode: 0 } : { running: true });
  const startEw = async () => {
    const p = ew.start([], null, {});
    const t = setInterval(() => {
      if (calls.some(c => c.method === 'proc.start' && c.params.name === 'aether')) {
        clearInterval(t);
        ew.onOutput('socks5 listening on 127.0.0.1:20810');
      }
    }, 25);
    try { await p; } finally { clearInterval(t); }
  };
  calls.length = 0;
  ew.running = false; ew.tunRaised = false;
  await startEw();
  /* BUILD 2049 (D4) SUPERSEDES the flag-clearing shape: the
   * identity is validated on its CONTENTS at every connect and
   * the ladder's success re-marks the flag — what matters is
   * that registration RAN when the identity was absent. */
  ok(calls.some(c => c.method === 'proc.start' && c.params.name === 'aether-register') &&
     storeSets.some(([k, v]) => k === 'aetherRegistered' && v === true),
    'aether: identity file missing -> registration ladder re-runs (contents re-validated per connect, BUILD 2049 D4)');
  await ew.stop();
  global.window.ember.aetherIdentityExists = async () => true; // identity present
  calls.length = 0;
  ew.running = false; ew.tunRaised = false;
  await startEw();
  ok(!calls.some(c => c.method === 'proc.start' && c.params.name === 'aether-register'),
    'aether: flag set and identity file present -> ladder skipped');
  await ew.stop();

  // ---- 8. FIX ROUND 1 (H3): exactly one notice in every path ----
  const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
  const h3Start = appSrc.indexOf('function showEmergencyAlternatives');
  let h3Depth = 0, h3End = -1;
  for (let i = appSrc.indexOf('{', h3Start); i < appSrc.length; i++) {
    if (appSrc[i] === '{') h3Depth++;
    else if (appSrc[i] === '}') { h3Depth--; if (h3Depth === 0) { h3End = i + 1; break; } }
  }
  ok(h3Start >= 0 && h3End > h3Start, 'h3: showEmergencyAlternatives extracted from the real app.js');
  const h3 = { appended: [], svcErrors: [] };
  const fakeEl = () => ({ className: '', id: '', textContent: '', children: [], onclick: null,
    appendChild(c) { this.children.push(c); }, addEventListener() {}, remove() {} });
  let unrelatedOpen = false, altOpen = false;
  const fakeDocument = {
    querySelector: sel => {
      if (sel === '#ember-alt-dialog') return altOpen ? fakeEl() : null;
      if (sel === '.ember-dialog-wrap') return (unrelatedOpen || altOpen) ? fakeEl() : null;
      return null;
    },
    createElement: () => fakeEl(),
    body: { appendChild(el) { h3.appended.push(el); } },
  };
  const showAlt = new Function('document', 'ENGINE_LABEL', 'store', 'showSvcError',
    appSrc.slice(h3Start, h3End) + '; return showEmergencyAlternatives;')(
    fakeDocument, { psiphon: 'Psiphon' }, { profiles: [] },
    e => h3.svcErrors.push(String((e && e.message) || e)));
  unrelatedOpen = true; altOpen = false;
  showAlt('psiphon', new Error('connect boom'));
  ok(h3.svcErrors.length === 1 && h3.appended.length === 0,
    'h3: unrelated dialog open -> exactly one notice, the sticky bar (no dialog, no silence)');
  unrelatedOpen = false; altOpen = false;
  showAlt('psiphon', new Error('connect boom'));
  ok(h3.appended.length === 1 && h3.appended[0].id === 'ember-alt-dialog' && h3.svcErrors.length === 1,
    'h3: no dialog open -> the alternatives dialog (own #ember-alt-dialog marker), no bar');
  altOpen = true;
  showAlt('psiphon', new Error('connect boom again'));
  ok(h3.appended.length === 1 && h3.svcErrors.length === 1,
    'h3: alternatives dialog already open -> nothing stacked, nothing duplicated');

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
