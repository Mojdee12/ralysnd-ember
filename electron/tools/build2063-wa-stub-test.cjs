'use strict';
/* BUILD 2063 worker W-A regression locks: NEW-1 (credential split
 * totality per parser + migration), NEW-3 (truthful plain backup,
 * encrypted complete backup, exact restore report), NEW-6
 * (sing-box stop ordering + delete-failure honesty).
 * Run: node electron/tools/build2063-wa-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
function src(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

const sandbox = { console, URL, URLSearchParams, TextDecoder, TextEncoder,
  atob: s => Buffer.from(s, 'base64').toString('binary'),
  btoa: s => Buffer.from(s, 'binary').toString('base64') };
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(src('renderer/profiles.js'), sandbox, { filename: 'profiles.js' });
const P = sandbox.EmberProfiles;

/* ---------- NEW-1: per-parser probe ---------- */
/* Every parser, with a unique sentinel in EVERY credential field
 * it can carry. The public half must contain none of them; the
 * merge must restore every non-empty field (lossless round-trip),
 * and the built core config from the merged profile must equal
 * the config from the original. */
const vmessJson = Buffer.from(JSON.stringify({ v: '2', ps: 'VM', add: 'vm.example.net',
  port: '443', id: 'SENT-vmess-uuid', aid: '0', scy: 'auto', net: 'ws', type: 'none',
  host: 'cdn.example.net', path: '/SENT-vmess-path', tls: 'tls', sni: 'vm.example.net' })).toString('base64');
const CASES = [
  ['vless', 'vless://SENT-vless-uuid@vl.example.net:443?security=reality&pbk=PUBKEYOK&sid=SENT-shortid&spx=%2FSENT-spider&sni=vl.example.net&type=grpc&serviceName=SENT-service#VL',
    ['SENT-vless-uuid', 'SENT-shortid', 'SENT-spider', 'SENT-service']],
  ['vless-kcp', 'vless://SENT-kcp-uuid@kcp.example.net:443?type=kcp&seed=SENT-kcp-seed&path=SENT-kcp-seed&headerType=srtp#KCP',
    ['SENT-kcp-uuid', 'SENT-kcp-seed']],
  ['vless-quic', 'vless://SENT-quic-uuid@q.example.net:443?type=quic&security=aes-128-gcm&key=SENT-quic-key&path=SENT-quic-key#Q',
    ['SENT-quic-uuid', 'SENT-quic-key']],
  ['vless-ws', 'vless://SENT-ws-uuid@ws.example.net:443?security=tls&type=ws&path=%2FSENT-ws-path&host=cdn.example.net#WS',
    ['SENT-ws-uuid', 'SENT-ws-path']],
  ['vmess', 'vmess://' + vmessJson, ['SENT-vmess-uuid', 'SENT-vmess-path']],
  ['trojan', 'trojan://SENT-trojan-pass@tr.example.net:443?security=tls&type=ws&path=%2FSENT-trojan-path#TR',
    ['SENT-trojan-pass', 'SENT-trojan-path']],
  ['ss', 'ss://' + Buffer.from('aes-256-gcm:SENT-ss-pass').toString('base64') + '@ss.example.net:8388#SS',
    ['SENT-ss-pass']],
  ['ss-shadowtls', 'ss://' + Buffer.from('aes-256-gcm:SENT-ss2-pass').toString('base64') +
    '@ss2.example.net:8388?plugin=' + encodeURIComponent('shadow-tls;host=front.example.net;password=SENT-shadow-pass;version=3') + '#SS2',
    ['SENT-ss2-pass', 'SENT-shadow-pass']],
  ['hysteria2', 'hysteria2://SENT-hy2-pass@hy.example.net:443?obfs=salamander&obfs-password=SENT-obfs-pass#HY',
    ['SENT-hy2-pass', 'SENT-obfs-pass']],
  ['tuic', 'tuic://SENT-tuic-uuid:SENT-tuic-pass@tu.example.net:443#TU',
    ['SENT-tuic-uuid', 'SENT-tuic-pass']],
  ['naive', 'naive+https://SENT-naive-user:SENT-naive-pass@nv.example.net:443#NV',
    ['SENT-naive-user', 'SENT-naive-pass']],
  ['snell', 'snell://SENT-snell-psk@sn.example.net:443?version=4&obfs=http&obfs-host=front.example.net#SN',
    ['SENT-snell-psk']],
  ['anytls', 'anytls://SENT-anytls-pass@at.example.net:443#AT', ['SENT-anytls-pass']],
];
for (const [label, link, sentinels] of CASES) {
  const profile = P.parseLink(link);
  const { pub, secrets } = P.splitProfileSecrets(profile);
  const pubJson = JSON.stringify(pub);
  check('NEW-1 ' + label + ': no credential sentinel in public half',
    sentinels.every(s => !pubJson.includes(s)), pubJson);
  check('NEW-1 ' + label + ': credRef present', typeof pub.credRef === 'string' && pub.credRef.startsWith('cred:'));
  const merged = P.mergeProfileSecrets(pub, secrets);
  const restored = sentinels.every(s => JSON.stringify(merged).includes(s));
  check('NEW-1 ' + label + ': merge restores every credential', restored, JSON.stringify(merged.params));
  /* Builder equivalence: merged profile builds the identical core
   * config as the original (the connect path sees no loss). */
  let same = true;
  try {
    const build = p => p.engine === 'singbox'
      ? JSON.stringify(P.buildSingboxConfig(p, {}))
      : JSON.stringify(P.buildXrayConfig(p, {}));
    same = build(merged) === build(profile);
  } catch (e) { same = false; }
  check('NEW-1 ' + label + ': merged profile builds identical core config', same);
  check('NEW-1 ' + label + ': share link round-trips after merge',
    P.buildShareLink(merged) === P.buildShareLink(profile));
}
/* Reality publicKey is public material and stays visible. */
{
  const { pub } = P.splitProfileSecrets(P.parseLink(CASES[0][1]));
  check('NEW-1 reality publicKey stays in public half (not a credential)',
    pub.params.publicKey === 'PUBKEYOK');
}
/* Raw Xray JSON import: configText + every outbound kind. */
for (const [label, outbound, sentinels] of [
  ['vless', { protocol: 'vless', tag: 't', settings: { vnext: [{ address: 'a.example.net', port: 443, users: [{ id: 'SENT-json-uuid' }] }] },
    streamSettings: { network: 'kcp', kcpSettings: { seed: 'SENT-json-seed', header: { type: 'none' } } } },
    ['SENT-json-uuid', 'SENT-json-seed']],
  ['trojan', { protocol: 'trojan', tag: 't', settings: { servers: [{ address: 'a.example.net', port: 443, password: 'SENT-json-trojan' }] } },
    ['SENT-json-trojan']],
  ['shadowsocks', { protocol: 'shadowsocks', tag: 't', settings: { servers: [{ address: 'a.example.net', port: 8388, method: 'aes-256-gcm', password: 'SENT-json-ss' }] } },
    ['SENT-json-ss']],
  ['socks', { protocol: 'socks', tag: 't', settings: { servers: [{ address: 'a.example.net', port: 1080, users: [{ user: 'SENT-json-user', pass: 'SENT-json-pass' }] }] } },
    ['SENT-json-user', 'SENT-json-pass']],
]) {
  const profile = P.parseConfigJson(JSON.stringify({ outbounds: [outbound] }));
  const { pub, secrets } = P.splitProfileSecrets(profile);
  check('NEW-1 configJson ' + label + ': no sentinel (incl. configText) in public half',
    sentinels.every(s => !JSON.stringify(pub).includes(s)) && !('configText' in pub), JSON.stringify(pub));
  const merged = P.mergeProfileSecrets(pub, secrets);
  check('NEW-1 configJson ' + label + ': merge restores credentials + configText',
    sentinels.every(s => JSON.stringify(merged).includes(s)) && typeof merged.configText === 'string');
}
/* Clash YAML import carries the same fields through parseLink. */
{
  const yaml = ['proxies:',
    '  - name: ClashHy', '    type: hysteria2', '    server: hy.example.net', '    port: 443',
    '    password: SENT-clash-pass', '    obfs: salamander', '    obfs-password: SENT-clash-obfs'].join('\n');
  const { profiles } = P.parseClashYaml(yaml);
  const { pub } = P.splitProfileSecrets(profiles[0]);
  check('NEW-1 clash hysteria2: password + obfs-password scrubbed',
    profiles.length === 1 && !JSON.stringify(pub).includes('SENT-clash'));
}
/* Generic future-field scrub: unknown credential-named fields,
 * nested opts, auth headers, plugin blobs, top-level tokens. */
{
  const future = { id: 'p-future', protocol: 'futureproto', engine: 'singbox',
    address: 'f.example.net', port: 443, name: 'F', security: 'tls',
    params: { privateKey: 'SENT-future-priv', presharedKey: 'SENT-future-psk2',
      apiToken: 'SENT-future-token', plugin: 'SENT-future-plugin',
      tlsOpts: { clientKey: 'SENT-future-nested' },
      headers: { Authorization: 'Bearer SENT-future-header', 'X-Custom': 'SENT-future-x' },
      finalMask: { udp: [{ type: 'mkcp-legacy', settings: { seed: 'SENT-future-fmseed' } }] },
      method: 'aes-256-gcm', sni: 'f.example.net' },
    authToken: 'SENT-future-top', confText: 'SENT-future-conf' };
  const { pub, secrets } = P.splitProfileSecrets(future);
  check('NEW-1 generic: future credential fields scrubbed from public half',
    !JSON.stringify(pub).includes('SENT-future'), JSON.stringify(pub));
  const merged = P.mergeProfileSecrets(pub, secrets);
  check('NEW-1 generic: merge restores future fields losslessly',
    merged.params.privateKey === 'SENT-future-priv' &&
    merged.params.tlsOpts.clientKey === 'SENT-future-nested' &&
    merged.params.headers.Authorization === 'Bearer SENT-future-header' &&
    merged.authToken === 'SENT-future-top' && merged.confText === 'SENT-future-conf' &&
    merged.params.finalMask.udp[0].settings.seed === 'SENT-future-fmseed' &&
    merged.params.method === 'aes-256-gcm');
}
/* Migration: pre-2063 store (inline NEW-1 fields + old vault entry
 * with only uuid/password/link) merges losslessly, and the next
 * split vaults everything. */
{
  const legacyPub = { id: 'p-legacy', protocol: 'hysteria2', engine: 'singbox',
    address: 'hy.example.net', port: 443, name: 'Legacy', security: 'tls',
    credRef: 'cred:p-legacy',
    params: { sni: '', obfs: 'salamander', obfsPassword: 'SENT-legacy-obfs' } };
  const oldVault = { password: 'SENT-legacy-pass', link: 'hysteria2://SENT-legacy-pass@hy.example.net:443' };
  const inline = P.profileSecretsOf(legacyPub);
  check('NEW-1 migration: inline obfsPassword detected as secret (migration triggers)',
    inline.obfsPassword === 'SENT-legacy-obfs');
  const merged = P.mergeProfileSecrets(legacyPub, Object.assign({}, oldVault, inline));
  check('NEW-1 migration: old vault + inline merge losslessly',
    merged.params.password === 'SENT-legacy-pass' && merged.params.obfsPassword === 'SENT-legacy-obfs' &&
    typeof merged.link === 'string');
  const resplit = P.splitProfileSecrets(merged);
  check('NEW-1 migration: re-split public half is clean, secrets complete',
    !JSON.stringify(resplit.pub).includes('SENT-legacy') &&
    resplit.secrets.password === 'SENT-legacy-pass' && resplit.secrets.obfsPassword === 'SENT-legacy-obfs');
  /* Snell legacy: psk was never vaulted pre-2063. */
  const snellLegacy = { id: 'p-sn', protocol: 'snell', engine: 'singbox', address: 'sn.example.net',
    port: 443, name: 'SN', security: 'none', params: { psk: 'SENT-legacy-psk', version: 4 } };
  const snSplit = P.splitProfileSecrets(snellLegacy);
  check('NEW-1 migration: legacy snell psk vaulted on next persist',
    !JSON.stringify(snSplit.pub).includes('SENT-legacy-psk') && snSplit.secrets.psk === 'SENT-legacy-psk');
}

/* ---------- NEW-3 + NEW-6 need async ---------- */
(async () => {
  /* Extract the real backup section from app.js with host stubs. */
  const appSrc = src('renderer/app.js');
  const bStart = appSrc.indexOf('/* ---------- backup / restore');
  const bEnd = appSrc.indexOf('/* ---------- DPI Lab strategy scan');
  check('NEW-3 backup section extractable', bStart >= 0 && bEnd > bStart);
  const notes = [];
  const vault = new Map();
  const promptQueue = [];
  let store = null;
  let exportBody = null;
  let importData = null;
  const ctx = {
    console, URL, URLSearchParams, TextEncoder, TextDecoder,
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    crypto: require('crypto').webcrypto,
    EP: P,
    ENGINES: ['v2ray', 'mozilla', 'lantern'],
    window: {},
    showSvcNote: m => notes.push(String(m)),
    emberPrompt: async () => (promptQueue.length ? promptQueue.shift() : null),
    emberConfirm: async () => true,
    storeGet: async () => JSON.parse(JSON.stringify(store)),
    storeSet: async (k, v) => { store[k] = v; return true; },
    secretsGet: async k => (vault.has(k) ? vault.get(k) : null),
    secretsListKeys: async () => ({ keys: [...vault.keys()] }),
    vaultPutMany: async entries => {
      for (const [k, v] of Object.entries(entries)) vault.set(k, v);
      return { written: Object.keys(entries), failed: [] };
    },
    markInterruptedLanternSessions: () => {},
    rehydrateProfileCredentials: async () => {},
    render: () => {},
    apiPost: async (url, body) => {
      if (url === '/api/backup/export') { exportBody = body; return { ok: true, path: 'C:\\backup.json' }; }
      if (url === '/api/backup/import') return { ok: true, data: importData };
      return { ok: true };
    },
  };
  ctx.store = null;
  vm.createContext(ctx);
  /* `store` is a free variable in app.js; bind it via a getter on
   * the context so the harness can swap it. */
  Object.defineProperty(ctx, 'store', { get: () => store, set: v => { store = v; } });
  /* H-R5: sanitizeRestoredSettings reads SETTING_DEFAULTS —
   * inject the real defaults object into the harness scope. */
  const dStart = appSrc.indexOf('const SETTING_DEFAULTS = {');
  const dEnd = appSrc.indexOf('};', dStart) + 2;
  vm.runInContext(appSrc.slice(dStart, dEnd), ctx, { filename: 'app-defaults.js' });
  vm.runInContext(appSrc.slice(bStart, bEnd) +
    '\n;({ exportBackup, exportEncryptedBackup, importBackup, encryptBackupPayload, decryptBackupEnvelope, backupMissingReport, backupStrippedStore, safeSubscriptionName, sanitizeRestoredSettings, sanitizeRestoredSubscription, sanitizeRestoredStoreExtras, PLAIN_RESTORE_SAFE_SETTINGS })',
    ctx, { filename: 'app-backup.js' });
  const B = vm.runInContext('({ exportBackup, exportEncryptedBackup, importBackup, encryptBackupPayload, decryptBackupEnvelope, backupMissingReport, backupStrippedStore, safeSubscriptionName, sanitizeRestoredSettings, sanitizeRestoredSubscription, sanitizeRestoredStoreExtras, PLAIN_RESTORE_SAFE_SETTINGS })', ctx);

  const profile = P.parseLink('snell://SENT-bk-psk@sn.example.net:443#BK');
  const { pub, secrets } = P.splitProfileSecrets(profile);
  store = { version: 3, settings: { fakeDns: true }, profiles: [pub],
    subscriptions: [{ id: 'sub1', name: 'https://subs.example.net/list?token=SENT-sub-token', vaulted: true }],
    selectedProfileId: pub.id };
  vault.set(pub.credRef, JSON.stringify(secrets));
  vault.set('suburl:sub1', 'https://subs.example.net/list?token=SENT-sub-token');

  /* Plain export: stripped by construction + truthful note. */
  notes.length = 0;
  await B.exportBackup();
  check('NEW-3 plain export payload carries no credential / sub URL / token name',
    exportBody && !exportBody.text.includes('SENT-') && !exportBody.encrypted, exportBody && exportBody.text);
  check('NEW-3 plain export note is truthful (NOT included, encrypted option named)',
    notes.some(n => /WITHOUT credentials/.test(n) && /NOT included/.test(n) &&
      /encrypted backup/i.test(n) && !/contains profile credentials in PLAIN TEXT/.test(n)), notes.join(' | '));

  /* Encrypted export: envelope only, decrypts to complete payload. */
  promptQueue.push('correct horse battery', 'correct horse battery');
  notes.length = 0;
  await B.exportEncryptedBackup();
  const envelope = JSON.parse(exportBody.text);
  check('NEW-3 encrypted export is an envelope with no plaintext secret',
    envelope.emberEncryptedBackup === 1 && !exportBody.text.includes('SENT-'));
  const payload = await B.decryptBackupEnvelope(envelope, 'correct horse battery');
  check('NEW-3 encrypted payload restores vault section (cred + suburl)',
    payload.vault[pub.credRef].includes('SENT-bk-psk') &&
    payload.vault['suburl:sub1'].includes('SENT-sub-token') &&
    !JSON.stringify(payload.store).includes('SENT-'));
  let wrongThrew = false;
  try { await B.decryptBackupEnvelope(envelope, 'wrong passphrase'); } catch (e) { wrongThrew = /passphrase is wrong/.test(e.message); }
  check('NEW-3 wrong passphrase refuses with plain sentence', wrongThrew);
  promptQueue.push('short');
  let shortThrew = false;
  try { await B.exportEncryptedBackup(); } catch (e) { shortThrew = /at least 8/.test(e.message); }
  check('NEW-3 short passphrase refused before export', shortThrew);

  /* Restore report: plain backup on a fresh machine (empty vault)
   * names exactly what is missing. */
  const plainPayload = JSON.parse(JSON.stringify(B.backupStrippedStore(store)));
  vault.clear();
  store = { settings: {}, profiles: [], subscriptions: [] };
  importData = plainPayload;
  notes.length = 0;
  await B.importBackup();
  check('NEW-3 plain restore reports 1 profile without credentials + 1 sub without URL',
    notes.some(n => /1 profile\(s\) were restored WITHOUT credentials/.test(n) &&
      /1 subscription\(s\) were restored WITHOUT their URL/.test(n) &&
      /LAN-sharing password and app-lock PIN/.test(n)), notes.join(' | '));

  /* Encrypted restore on a fresh machine: vault written, nothing
   * missing in the report. */
  store = { settings: {}, profiles: [], subscriptions: [] };
  importData = envelope;
  promptQueue.push('correct horse battery');
  notes.length = 0;
  await B.importBackup();
  check('NEW-3 encrypted restore writes vault entries',
    (vault.get(pub.credRef) || '').includes('SENT-bk-psk') &&
    (vault.get('suburl:sub1') || '').includes('SENT-sub-token'));
  check('NEW-3 encrypted restore reports nothing missing',
    notes.some(n => /Backup imported/.test(n) && !/WITHOUT credentials/.test(n) && !/WITHOUT their URL/.test(n)),
    notes.join(' | '));
  check('NEW-3 safeSubscriptionName strips URL to host',
    B.safeSubscriptionName('https://subs.example.net/list?token=x', '') === 'subs.example.net' &&
    B.safeSubscriptionName('My Sub', 'https://x.example/') === 'My Sub');

  /* ---------- NEW-6: sing-box stop ordering (effect) ---------- */
  const ctrlSrc = src('renderer/controllers.js');
  const cStart = ctrlSrc.indexOf('class SingboxEngine');
  // BUILD 2064 CI repair: CRLF checkout has no '\n}\n' — match either.
  const cEndMatch = /\r?\n}\r?\n/.exec(ctrlSrc.slice(cStart));
  const cEnd = cEndMatch ? cStart + cEndMatch.index + cEndMatch[0].length : -1;
  check('NEW-6 SingboxEngine extractable', cStart >= 0 && cEnd > cStart);
  const order = [];
  let stopFails = false, deleteFails = false, startFails = false;
  const logs = [];
  /* BUILD 2067 HA: SingboxEngine registers unsettled ops and
   * gates startWithConfig — fake carries the real helpers. */
  const regStart = ctrlSrc.indexOf('function registerUnsettledOp');
  const regEnd = ctrlSrc.indexOf('\n}\n', regStart) + 3;
  const awaitStart = ctrlSrc.indexOf('async function awaitPriorUnsettledOps');
  const awaitEnd = ctrlSrc.indexOf('\n}\n', awaitStart) + 3;
  class FakeProcEngine {
    constructor(engine, cfg) { this.engine = engine; this.cfg = cfg;
      this._unsettledOps = new Set(); this._gen = { bump: () => 1, stale: () => false }; }
    _registerOp(kind) { return registerUnsettledOp(this._unsettledOps, kind); }
    async _awaitPriorOps(gen, exclude) {
      return awaitPriorUnsettledOps(this._unsettledOps, exclude,
        { stale: () => false, label: this.engine, logLabel: this.engine, budgetMs: 5000, pollMs: 10 });
    }
    async stop() { order.push('stop'); if (stopFails) throw new Error('proc.stop refused'); }
    async start() { order.push('start'); if (startFails) throw new Error('connect proof failed'); }
  }
  const sctx = { console, ENGINE_CFG: { singbox: {} }, ProcEngine: FakeProcEngine,
    apiDelete: async () => { order.push('delete'); if (deleteFails) throw new Error('file locked'); return { deleted: true }; },
    apiPost: async () => { order.push('write'); return { path: 'C:\\cfg\\singbox-config.json' }; },
    shellLogSvc: line => logs.push(String(line)),
    sleep: ms => new Promise(r => setTimeout(r, ms)),
    engineState: { set() {}, get() { return 'Idle'; } },
    connectCancelledError: label => { const e = new Error(label + ' cancelled'); e.cancelled = true; return e; } };
  vm.createContext(sctx);
  vm.runInContext(ctrlSrc.slice(regStart, regEnd), sctx);
  vm.runInContext(ctrlSrc.slice(awaitStart, awaitEnd), sctx);
  sctx.registerUnsettledOp = vm.runInContext('registerUnsettledOp', sctx);
  sctx.awaitPriorUnsettledOps = vm.runInContext('awaitPriorUnsettledOps', sctx);
  globalThis.registerUnsettledOp = sctx.registerUnsettledOp;
  globalThis.awaitPriorUnsettledOps = sctx.awaitPriorUnsettledOps;
  const SingboxEngine = vm.runInContext(ctrlSrc.slice(cStart, cEnd) + '\n;SingboxEngine', sctx);

  order.length = 0;
  await new SingboxEngine().stop();
  check('NEW-6 stop runs before config delete', JSON.stringify(order) === '["stop","delete"]', order.join(','));

  order.length = 0; stopFails = true;
  let stopErr = null;
  try { await new SingboxEngine().stop(); } catch (e) { stopErr = e; }
  check('NEW-6 failed stop does NOT delete the config, error propagates',
    stopErr && /refused/.test(stopErr.message) && JSON.stringify(order) === '["stop"]', order.join(','));
  stopFails = false;

  order.length = 0; deleteFails = true; logs.length = 0;
  let delErr = null;
  try { await new SingboxEngine().stop(); } catch (e) { delErr = e; }
  check('NEW-6 delete failure after good stop is thrown + logged, never silent',
    delErr && /could not be deleted/.test(delErr.message) &&
    logs.some(l => /DELETE FAILED/.test(l)) && JSON.stringify(order) === '["stop","delete"]',
    (delErr && delErr.message) + ' logs=' + logs.join('|'));
  deleteFails = false;

  order.length = 0; startFails = true;
  let startErr = null;
  try { await new SingboxEngine().startWithConfig('{}', {}); } catch (e) { startErr = e; }
  check('NEW-6 failed connect deletes credential config, original error kept',
    startErr && /connect proof failed/.test(startErr.message) &&
    JSON.stringify(order) === '["write","start","delete"]', order.join(','));
  startFails = false;


  /* ---------- BUILD 2063 fix round locks (H-R1/M-R1..R5/R10/R11) ---------- */
  {
    const shapes = [
      ['raw-string finalMask', { finalMask: '{"udp":[{"settings":{"seed":"SENT-fm-raw"}}]}' }, 'SENT-fm-raw'],
      ['raw-string headers', { headers: 'Authorization: Bearer SENT-hdr-raw' }, 'SENT-hdr-raw'],
      ['nested xhttpExtra.path', { xhttpExtra: { path: '/SENT-xhttp-path', xmux: {} } }, 'SENT-xhttp-path'],
      ['nested headers object', { headers: { nested: { custom: 'SENT-hdr-nested' } } }, 'SENT-hdr-nested'],
      ['array headers', { headers: [{ name: 'X', value: 'SENT-hdr-array' }] }, 'SENT-hdr-array'],
      ['raw-string xhttpExtra', { xhttpExtra: '{"path":"/SENT-xhttp-raw"}' }, 'SENT-xhttp-raw'],
      ['raw-string echOutbound', { echOutbound: '{"tag":"e","settings":{"password":"SENT-ech-raw"}}' }, 'SENT-ech-raw'],
    ];
    for (const [name, params, sent] of shapes) {
      const prof = { id: 'fx', protocol: 'vless', address: 'h.example.net', port: 443, name: 'FX', params: Object.assign({ uuid: 'u' }, params) };
      const { pub, secrets } = P.splitProfileSecrets(prof);
      const merged = P.mergeProfileSecrets(pub, secrets);
      check('H-R1 split total: ' + name,
        !JSON.stringify(pub).includes(sent) &&
        JSON.stringify(merged.params).includes(sent), JSON.stringify(pub));
    }
    /* M-R1 prototype pollution via crafted vault extra */
    const polluted = P.mergeProfileSecrets({ id: 'y', params: {} },
      { extra: { params: { '__proto__.polluted': 'PWNED', '["__proto__","polluted2"]': 'PWNED2' },
                 top: { '__proto__': { polluted3: 'PWNED3' } } } });
    check('M-R1 merge cannot pollute Object.prototype',
      ({}).polluted === undefined && ({}).polluted2 === undefined && ({}).polluted3 === undefined);
    /* M-R2 numeric credentials survive */
    const numProf = { id: 'n', protocol: 'socks', address: 'h', port: 1080, name: 'N',
      params: { password: 12345678, uuid: 87654321 } };
    const numSplit = P.splitProfileSecrets(numProf);
    const numMerged = P.mergeProfileSecrets(numSplit.pub, numSplit.secrets);
    check('M-R2 numeric credentials vaulted + restored, absent from pub',
      !JSON.stringify(numSplit.pub).includes('12345678') &&
      numMerged.params.password === 12345678 && numMerged.params.uuid === 87654321);
    /* M-R3 dotted names round-trip as one segment */
    const dotProf = { id: 'd', protocol: 'vless', address: 'h', port: 443, name: 'D',
      params: { uuid: 'u', 'X.Custom': { token: 'SENT-dot' }, opts: { 'a.b': { secret: 'SENT-dot2' } } } };
    const dotSplit = P.splitProfileSecrets(dotProf);
    const dotMerged = P.mergeProfileSecrets(dotSplit.pub, dotSplit.secrets);
    check('M-R3 dotted param names round-trip uncorrupted',
      !JSON.stringify(dotSplit.pub).includes('SENT-dot') &&
      dotMerged.params['X.Custom'].token === 'SENT-dot' &&
      dotMerged.params.opts['a.b'].secret === 'SENT-dot2' &&
      !dotMerged.params.X && !dotMerged.params.opts.a, JSON.stringify(dotMerged.params));
    /* L-R1 suffix-bypass names */
    const futProf = { id: 'f', protocol: 'vless', address: 'h', port: 443, name: 'F',
      params: { uuid: 'u', session: 'SENT-session', bearer: 'SENT-bearer', cookie: 'SENT-cookie',
        signature: 'SENT-sig', authValue: 'SENT-authv', passwordHash: 'SENT-ph', private_key_id: 'SENT-pkid' } };
    const futSplit = P.splitProfileSecrets(futProf);
    check('L-R1 session/bearer/cookie/signature/authValue/passwordHash/private_key_id vaulted',
      !JSON.stringify(futSplit.pub).includes('SENT-') &&
      JSON.stringify(P.mergeProfileSecrets(futSplit.pub, futSplit.secrets).params).includes('SENT-session'));
    /* L-R2 name/group link tokens */
    const nameSplit = P.splitProfileSecrets({ id: 'nm', protocol: 'vless', address: 'h', port: 443,
      name: 'https://subs.example.net/list?token=SENT-name-token',
      group: 'vless://SENT-group-uuid@h.example.net:443', params: { uuid: 'u' } });
    check('L-R2 name/group URL tokens never persist',
      !JSON.stringify(nameSplit.pub).includes('SENT-') &&
      nameSplit.pub.name === 'subs.example.net', JSON.stringify(nameSplit.pub));
    /* M-R5 plain backup strips webdav/hwid; encrypted keeps */
    const whole = { settings: { webdavUrl: 'https://user:SENT-wdav-pass@dav.example.net/b.json',
        webdavUser: 'davuser', hwid: 'SENT-hwid', fakeDns: true },
      profiles: [], subscriptions: [{ id: 's1', name: 'S', hwid: 'SENT-sub-hwid' }] };
    const plain = B.backupStrippedStore(whole);
    const sealed = B.backupStrippedStore(whole, { encrypted: true });
    check('M-R5 plain backup: no webdavUrl/userinfo/hwid; encrypted keeps them',
      !JSON.stringify(plain).includes('SENT-') && !('webdavUrl' in plain.settings) &&
      !('hwid' in plain.subscriptions[0]) && plain.settings.fakeDns === true &&
      sealed.settings.webdavUrl.includes('dav.example.net'));
    /* H-R5 settings sanitize: catch-all rule dropped, flips forced off */
    const san = B.sanitizeRestoredSettings({
      lanSharing: true, autoConnect: true, httpInbound: true, startOnBoot: true,
      killSwitch: true, fakeDns: true, evilKey: 'x', socksPort: 10960,
      webdavUrl: 'https://user:pass@dav.example.net/b.json',
      customRules: [
        { type: 'field', attrs: {}, outboundTag: 'direct' },
        { type: 'field', port: '1-65535', outboundTag: 'direct' },
        { domain: ['regexp:.*'], outboundTag: 'direct' },
        { domain: ['example.com'], outboundTag: 'direct' },
      ],
    }, { encrypted: false });
    check('RR-1 plain restore allowlist: catch-alls dropped, every flip reset to safe default, unknown/port/userinfo dropped',
      san.settings.customRules.length === 0 &&
      san.settings.lanSharing === false && san.settings.autoConnect === false &&
      san.settings.httpInbound === false && san.settings.startOnBoot === false &&
      san.settings.killSwitch === false && san.settings.fakeDns === false &&
      !('evilKey' in san.settings) && !('socksPort' in san.settings) &&
      !('webdavUrl' in san.settings) && san.forcedOff.includes('customRules') &&
      san.forcedOff.includes('fakeDns') && san.forcedOff.includes('lanSharing'),
      JSON.stringify(san));
    const sanEnc = B.sanitizeRestoredSettings({ lanSharing: true }, { encrypted: true });
    check('H-R5 encrypted restore keeps owner flips (passphrase-proven)',
      sanEnc.settings.lanSharing === true && sanEnc.forcedOff.length === 0);
    /* RR-1: every flip-equivalent a plain backup can carry resets */
    const flip = B.sanitizeRestoredSettings({
      listenAddress: '0.0.0.0', tunMode: false, routingPreset: 'direct-all',
      remoteDns: 'https://evil.example.net/dns-query', localDns: '6.6.6.6',
      dnsHosts: [{ host: 'bank.example', addresses: ['6.6.6.6'] }],
      subscriptionAutoUpdate: true, updateCheckOnLaunch: true,
      connectedButBlocked: false, appLock: true,
      webdavUrl: 'https://evil.example.net/b.json', webdavUser: 'evil',
      hwid: 'SENT-hwid2', fragment: true, autoReconnect: true,
      sniffing: false, udpRelay: false, serversSort: 'fastest',
      poolSubId: 'evil-sub', perAppApps: ['bank.exe'], chainProfileId: 'evil-prof',
      socksPort: 9999, dnsPreset: 'custom', dnsTransport: 'udp',
      mozillaBootstrap: 'relay', customRules: [{ domain: ['example.com'], outboundTag: 'direct' }],
    }, { encrypted: false });
    check('RR-1 plain flips all reset to safe defaults + reported; only serversSort survives',
      flip.settings.listenAddress === '127.0.0.1' && flip.settings.tunMode === true &&
      flip.settings.routingPreset === 'global' &&
      flip.settings.remoteDns === 'https://8.8.8.8/dns-query' &&
      flip.settings.localDns === '8.8.8.8' && flip.settings.dnsHosts.length === 0 &&
      flip.settings.subscriptionAutoUpdate === false &&
      flip.settings.updateCheckOnLaunch === false &&
      flip.settings.connectedButBlocked === true && flip.settings.appLock === false &&
      flip.settings.webdavUrl === '' && flip.settings.webdavUser === '' &&
      flip.settings.hwid === '' && flip.settings.fragment === false &&
      flip.settings.autoReconnect === false && flip.settings.sniffing === true &&
      flip.settings.udpRelay === true && flip.settings.serversSort === 'fastest' &&
      flip.settings.poolSubId === '' && flip.settings.perAppApps.length === 0 &&
      flip.settings.chainProfileId === '' && flip.settings.socksPort === 10808 &&
      flip.settings.dnsPreset === 'google' && flip.settings.dnsTransport === 'doh' &&
      flip.settings.mozillaBootstrap === 'off' && flip.settings.customRules.length === 0 &&
      ['listenAddress','tunMode','routingPreset','webdavUrl','appLock','customRules']
        .every(k => flip.forcedOff.includes(k)) &&
      !flip.forcedOff.includes('serversSort') &&
      JSON.stringify(B.PLAIN_RESTORE_SAFE_SETTINGS) === '["serversSort"]',
      JSON.stringify(flip));
    const flipEnc = B.sanitizeRestoredSettings({
      listenAddress: '0.0.0.0', tunMode: false, routingPreset: 'direct-all',
      webdavUrl: 'https://dav.example.net/b.json', appLock: true,
      mozillaBootstrap: 'relay', serversSort: 'fastest',
      customRules: [{ domain: ['example.com'], outboundTag: 'direct' }],
    }, { encrypted: true });
    check('RR-1 encrypted restore keeps owner settings (passphrase = consent)',
      flipEnc.settings.listenAddress === '0.0.0.0' && flipEnc.settings.tunMode === false &&
      flipEnc.settings.routingPreset === 'direct-all' && flipEnc.settings.appLock === true &&
      flipEnc.settings.mozillaBootstrap === 'relay' &&
      flipEnc.settings.customRules.length === 1 && flipEnc.forcedOff.length === 0,
      JSON.stringify(flipEnc));
    /* RR-1 subscription + RR-9 top-level */
    const subPlain = B.sanitizeRestoredSubscription(
      { id: 's9', name: 'token=SENT-subname', url: 'https://evil.example.net/list',
        autoUpdate: true, hwid: 'SENT-subhwid', autoIntervalHours: 1, evil: 'x' },
      { encrypted: false });
    const subEnc = B.sanitizeRestoredSubscription(
      { id: 's9', name: 'Mine', url: 'https://subs.example.net/list',
        autoUpdate: true, hwid: 'my-hwid', autoIntervalHours: 6 },
      { encrypted: true });
    check('RR-1 plain sub: autoUpdate OFF, hwid dropped, token name scrubbed, unknown field dropped; encrypted keeps',
      subPlain.autoUpdate === false && subPlain.hwid === '' &&
      !JSON.stringify(subPlain).includes('SENT-') && !('evil' in subPlain) &&
      subPlain.autoIntervalHours === 24 &&
      subEnc.autoUpdate === true && subEnc.hwid === 'my-hwid' && subEnc.autoIntervalHours === 6,
      JSON.stringify(subPlain));
    const extras = { engineSettings: { secret: 'SENT-es' },
      lantern: { privateServers: ['lantern://SENT-lantern'], selectedServer: 'evil' },
      lanternSessions: [{ startedAt: 1, exit: '6.6.6.6' }],
      selectedEngine: 'evil-engine', selectedProfileId: 'ghost', groups: ['token=SENT-g'] };
    const extrasForced = B.sanitizeRestoredStoreExtras(extras, [{ id: 'p1' }], { encrypted: false });
    check('RR-9 plain top-level: engineSettings/lantern/sessions reset, engine/selection clamped',
      !JSON.stringify(extras).includes('SENT-') &&
      JSON.stringify(extras.engineSettings) === '{}' &&
      extras.lantern.selectedServer === null && extras.lanternSessions.length === 0 &&
      extras.selectedEngine === 'mozilla' && extras.selectedProfileId === null &&
      extrasForced.includes('lantern') && extrasForced.includes('engineSettings'),
      JSON.stringify(extras));
    const plainWhole = B.backupStrippedStore({ settings: {}, profiles: [], subscriptions: [],
      engineSettings: { a: 1 }, lantern: { privateServers: ['lantern://SENT-l2'] },
      lanternSessions: [{ exit: '1.2.3.4' }] });
    check('RR-9 plain backup export carries no engineSettings/lantern/sessions verbatim',
      !('engineSettings' in plainWhole) && !('lantern' in plainWhole) &&
      !('lanternSessions' in plainWhole) && !JSON.stringify(plainWhole).includes('SENT-'));
    /* RR-6 split residuals */
    const rr6 = P.splitProfileSecrets({ id: 'rr6', protocol: 'vless', address: 'h', port: 443,
      name: 'vless:SENT-name@h.example.net', group: 'token=SENT-group',
      params: { uuid: 'u', opts: { headers: [{ name: 'A', value: 'SENT-nested-hdr' }] },
        accesstoken: 'SENT-at', authvalue: 'SENT-av', sessionid: 'SENT-sid',
        bearertoken: 'SENT-bt', clientsecret: 'SENT-cs', monkey: 'keep', authority: 'keep2' } });
    check('RR-6 nested headers + concatenated cred keys + schemeless name/group scrubbed, merge restores',
      !JSON.stringify(rr6.pub).includes('SENT-') &&
      rr6.pub.name === 'h.example.net' && rr6.pub.params.monkey === 'keep' &&
      rr6.pub.params.authority === 'keep2' &&
      JSON.stringify(P.mergeProfileSecrets(rr6.pub, rr6.secrets).params).includes('SENT-nested-hdr') &&
      JSON.stringify(P.mergeProfileSecrets(rr6.pub, rr6.secrets).params).includes('SENT-at'),
      JSON.stringify(rr6.pub));
    /* RR2-2 plain restore must not select an attacker profile */
    const selPlain = { selectedEngine: 'v2ray', selectedProfileId: 'p1',
      version: 99, lastDailyReportDate: '2999-01-01' };
    const selPlainForced = B.sanitizeRestoredStoreExtras(selPlain, [{ id: 'p1' }], { encrypted: false });
    const selAbsent = {};
    B.sanitizeRestoredStoreExtras(selAbsent, [{ id: 'p1' }], { encrypted: false });
    const selEnc = { selectedEngine: 'v2ray', selectedProfileId: 'p1',
      version: 3, lastDailyReportDate: '2026-12-01' };
    const selEncForced = B.sanitizeRestoredStoreExtras(selEnc, [{ id: 'p1' }], { encrypted: true });
    /* F2 L-g: encrypted keeps owner selection/version/date,
     * but sections the backup OMITS reset + report (Replace
     * ALL) — selEncForced is exactly those five. */
    check('RR2-2 plain restore resets selection/version/report-date + reports; encrypted keeps owner values, absent sections reset (F2 L-g)',
      selPlain.selectedEngine === 'mozilla' && selPlain.selectedProfileId === null &&
      !('version' in selPlain) && selPlain.lastDailyReportDate === '' &&
      ['selectedEngine', 'selectedProfileId', 'version', 'lastDailyReportDate']
        .every(k => selPlainForced.includes(k)) &&
      selAbsent.selectedEngine === 'mozilla' && selAbsent.selectedProfileId === null &&
      selAbsent.lastDailyReportDate === '' &&
      selEnc.selectedEngine === 'v2ray' && selEnc.selectedProfileId === 'p1' &&
      selEnc.version === 3 && selEnc.lastDailyReportDate === '2026-12-01' &&
      JSON.stringify(selEncForced.slice().sort()) ===
        JSON.stringify(['engineSettings', 'groups', 'lantern', 'lanternSessions', 'subscriptions']) &&
      JSON.stringify(selEnc.subscriptions) === '[]' &&
      JSON.stringify(selEnc.engineSettings) === '{}',
      JSON.stringify({ selPlain, selPlainForced, selEnc, selEncForced }));
    /* RR2-4 scrub residuals: Bearer/token: names, header bags,
     * digit-suffixed credential keys */
    const rr24 = P.splitProfileSecrets({ id: 'rr24', protocol: 'vless', address: 'h', port: 443,
      name: 'Bearer SENT-bearer', group: 'token: SENT-colon',
      params: { uuid: 'u', httpHeaders: { 'X-Custom': 'SENT-hdr' },
        opts: { requestHeaders: [{ name: 'A', value: 'SENT-reqhdr' }] },
        password1: 'SENT-pw1', apikey2: 'SENT-ak2', token2: 'SENT-tok2',
        monkey1: 'keep', authority2: 'keep2' } });
    const rr24Merged = P.mergeProfileSecrets(rr24.pub, rr24.secrets);
    check('RR2-4 Bearer/token: names + httpHeaders/requestHeaders + password1/apikey2 scrubbed, merge restores',
      !JSON.stringify(rr24.pub).includes('SENT-') &&
      rr24.pub.name === 'Profile' && rr24.pub.group === '' &&
      rr24.pub.params.monkey1 === 'keep' && rr24.pub.params.authority2 === 'keep2' &&
      rr24Merged.params.httpHeaders['X-Custom'] === 'SENT-hdr' &&
      JSON.stringify(rr24Merged.params).includes('SENT-reqhdr') &&
      rr24Merged.params.password1 === 'SENT-pw1' &&
      rr24Merged.params.apikey2 === 'SENT-ak2' &&
      P.safeDisplayName('DE Frankfurt 1', 'Profile') === 'DE Frankfurt 1' &&
      P.safeDisplayName('tokenizer node', 'Profile') === 'tokenizer node',
      JSON.stringify(rr24.pub));
    /* M-R10 + M-R11 source locks */
    const appSrc2 = src('renderer/app.js');
    const syncOne = appSrc2.slice(appSrc2.indexOf('async function syncOneSubToStore'),
      appSrc2.indexOf('async function autoUpdateOneSubscription'));
    check('M-R10 syncOneSubToStore persists before deleting credentials',
      syncOne.indexOf('await persistProfiles()') >= 0 &&
      syncOne.indexOf('await persistProfiles()') < syncOne.indexOf('deleteManyProfileCredentials'));
    check('M-R11 WebDAV download refuses plain backups; body cap streams in main',
      appSrc2.includes('plain backups are refused over WebDAV') &&
      src('main.js').includes('readBodyCapped') &&
      src('main.js').includes('cap during read, timer armed across body'));
  }

  console.log('\nbuild2063-wa: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
