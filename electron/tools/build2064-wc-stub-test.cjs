'use strict';
/* BUILD 2064 Worker C regression locks: L-1 geo user-asset update,
 * L-2 subscription quota/expiry, L-3 Hysteria v1 via sing-box.
 * Real modules throughout (geo-assets, proc-manager, v2ray-manager,
 * profiles, v2ray-subs); network/core spawns are faked at the seams
 * those modules already expose. Exit code is the gate. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { EventEmitter } = require('events');

let failures = 0, count = 0;
function check(name, cond, extra) {
  count++;
  if (cond) console.log('ok ' + count + ' - ' + name);
  else { failures++; console.log('NOT OK ' + count + ' - ' + name + (extra ? ' :: ' + extra : '')); }
}
function throws(name, fn, re) {
  try { fn(); check(name, false, 'did not throw'); }
  catch (e) { check(name, !re || re.test(e.message), e.message); }
}
async function rejects(name, fn, re) {
  try { await fn(); check(name, false, 'did not reject'); }
  catch (e) { check(name, !re || re.test(e.message), e.message); }
}
const src = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

global.window = {};
eval(src('renderer/profiles.js').replace(/\r\n/g, '\n'));
const EP = global.window.EmberProfiles;
const { createGeoAssets, extractGeoPair, crc32, GEO_SOURCE_URL, GEO_SOURCE_SHA256 } =
  require('../host/geo-assets');
const { ProcManager } = require('../host/proc-manager');
const { createV2rayManager } = require('../host/v2ray-manager');

/* ---------- zip fixture builder (store + deflate) ---------- */
function makeZip(entries) {
  const locals = [], centrals = [];
  let off = 0;
  for (const [name, data, method] of entries) {
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const comp = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const nameBuf = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(method || 0, 8); lh.writeUInt32LE(crc32(raw), 14);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(method || 0, 10); ch.writeUInt32LE(crc32(raw), 16);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(off, 42);
    centrals.push(ch, nameBuf);
    off += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, eocd]);
}
function fakeHttpsServing(body, headers) {
  return {
    get(url, opts, cb) {
      const req = new EventEmitter();
      req.destroy = (e) => req.emit('error', e);
      process.nextTick(() => {
        const res = new EventEmitter();
        res.statusCode = 200; res.headers = headers || {};
        res.resume = () => {}; res.destroy = () => {};
        cb(res);
        /* setImmediate, not nextTick: the manager attaches its data
         * handlers in a promise microtask after resolve(res), and
         * Node drains nextTick before microtasks — data would be lost. */
        setImmediate(() => { res.emit('data', body); res.emit('end'); });
      });
      return req;
    },
  };
}
function fakeCoreSpawn(record, behaviour) {
  return (exe, args, opts) => {
    record.push({ exe, args, opts });
    const child = new EventEmitter();
    child.stderr = new EventEmitter(); child.stdout = new EventEmitter();
    child.kill = () => {};
    process.nextTick(() => {
      if (behaviour === 'enoent') {
        const e = new Error('spawn ENOENT'); e.code = 'ENOENT';
        child.emit('error', e);
      } else if (behaviour === 'reject') {
        child.stderr.emit('data', 'illegal domain rule: geosite:category-ir');
        child.emit('close', 1);
      } else child.emit('close', 0);
    });
    return child;
  };
}

(async () => {
  /* ================= L-1 geo ================= */
  check('L-1 pinned source is the task URL + SHA-256',
    GEO_SOURCE_URL === 'https://github.com/patterniha/Xray-core/releases/download/v26.12.8/Xray-windows-64.zip' &&
    GEO_SOURCE_SHA256 === 'c0d2d605b91e4b1ce0c88416303e8725e7bc36caf7309ca23a5ab8ced4e5f639');
  const geoip1 = Buffer.alloc(4096, 0x11), geosite1 = Buffer.alloc(3072, 0x22);
  const zip1 = makeZip([['xray.exe', Buffer.from('MZ-fake')], ['geoip.dat', geoip1, 8], ['geosite.dat', geosite1, 0], ['LICENSE', 'x']]);
  const pair = extractGeoPair(zip1);
  check('L-1 extract reads ONLY the pair (xray.exe ignored, deflate+store)',
    pair['geoip.dat'].equals(geoip1) && pair['geosite.dat'].equals(geosite1) &&
    Object.keys(pair).length === 2);
  throws('L-1 half pair refuses', () => extractGeoPair(makeZip([['geoip.dat', geoip1]])), /no geosite\.dat/);
  throws('L-1 duplicate entry refuses',
    () => extractGeoPair(makeZip([['geoip.dat', geoip1], ['geoip.dat', geoip1], ['geosite.dat', geosite1]])), /twice/);
  throws('L-1 nested path entry is not the root pair',
    () => extractGeoPair(makeZip([['sub/geoip.dat', geoip1], ['geosite.dat', geosite1]])), /no geoip\.dat/);
  throws('L-1 non-zip refuses', () => extractGeoPair(Buffer.from('not a zip at all........')), /not a zip/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2064-wc-'));
  const coreCalls = [];
  const geo = createGeoAssets({
    dir: path.join(tmp, 'geo-assets'), minBytes: 1024,
    httpsImpl: fakeHttpsServing(zip1),
    sourceSha256: sha256(zip1),
    corePaths: { path: (k) => '/fake/' + k + '.exe' },
    spawnImpl: fakeCoreSpawn(coreCalls, 'ok'),
    now: () => 1799000000000,
  });
  let st = geo.status();
  check('L-1 initial status is bundled, no asset dir', st.source === 'bundled' && geo.assetDir() === null);
  check('L-1 bundled env strips an inherited/renderer override',
    !('XRAY_LOCATION_ASSET' in geo.xrayEnv({ XRAY_LOCATION_ASSET: '/evil', PATH: 'x' })));
  st = await geo.update();
  check('L-1 update activates the validated pair', st.source === 'updated' && st.coreTest === 'passed' &&
    st.geoipBytes === 4096 && st.geositeBytes === 3072 && !!geo.assetDir(), JSON.stringify(st));
  check('L-1 core -test ran with the staging asset dir + geo config',
    coreCalls.length === 1 && coreCalls[0].args.includes('-test') &&
    /staging-/.test(coreCalls[0].opts.env.XRAY_LOCATION_ASSET));
  check('L-1 updated env points at current/', geo.xrayEnv({}).XRAY_LOCATION_ASSET === geo.assetDir() &&
    /current$/.test(geo.assetDir()));
  check('L-1 no xray.exe was extracted beside the pair',
    !fs.existsSync(path.join(geo.assetDir(), 'xray.exe')) &&
    !fs.existsSync(path.join(geo.assetDir(), 'geo-test-config.json')));

  /* Second update: previous generation kept; then hash failure
   * leaves the active pair untouched (rollback). */
  const zip2 = makeZip([['geoip.dat', Buffer.alloc(5000, 0x33), 8], ['geosite.dat', Buffer.alloc(3000, 0x44), 8]]);
  const geo2 = createGeoAssets({
    dir: path.join(tmp, 'geo-assets'), minBytes: 1024,
    httpsImpl: fakeHttpsServing(zip2), sourceSha256: sha256(zip2),
    corePaths: { path: () => '/fake/xray.exe' }, spawnImpl: fakeCoreSpawn([], 'ok'),
  });
  st = await geo2.update();
  check('L-1 second update swaps and keeps previous generation',
    st.geoipBytes === 5000 && fs.existsSync(path.join(tmp, 'geo-assets', 'previous', 'geoip.dat')) &&
    fs.statSync(path.join(tmp, 'geo-assets', 'previous', 'geoip.dat')).size === 4096);
  const geoBadHash = createGeoAssets({
    dir: path.join(tmp, 'geo-assets'), minBytes: 1024,
    httpsImpl: fakeHttpsServing(zip1), sourceSha256: '0'.repeat(64),
    corePaths: { path: () => '/fake/xray.exe' }, spawnImpl: fakeCoreSpawn([], 'ok'),
  });
  await rejects('L-1 zip hash mismatch refuses', () => geoBadHash.update(), /pinned SHA-256/);
  check('L-1 active pair untouched after hash refusal', geo2.status().geoipBytes === 5000);
  const geoCoreReject = createGeoAssets({
    dir: path.join(tmp, 'geo-assets'), minBytes: 1024,
    httpsImpl: fakeHttpsServing(zip1), sourceSha256: sha256(zip1),
    corePaths: { path: () => '/fake/xray.exe' }, spawnImpl: fakeCoreSpawn([], 'reject'),
  });
  await rejects('L-1 core-rejected pair refuses (rollback)', () => geoCoreReject.update(), /core rejected/);
  check('L-1 active pair untouched after core rejection', geo2.status().geoipBytes === 5000);
  const geoNoBin = createGeoAssets({
    dir: path.join(tmp, 'geo2'), minBytes: 1024,
    httpsImpl: fakeHttpsServing(zip1), sourceSha256: sha256(zip1),
    corePaths: { path: () => '/fake/xray.exe' }, spawnImpl: fakeCoreSpawn([], 'enoent'),
  });
  st = await geoNoBin.update();
  check('L-1 missing binary = size/hash validation, stated', st.source === 'updated' && st.coreTest === 'skipped-no-binary');
  /* Corrupt the active pair: status falls back to bundled. */
  fs.appendFileSync(path.join(geo2.assetDir(), 'geoip.dat'), 'tamper');
  st = geo2.status();
  check('L-1 corrupt/incomplete pair falls back to bundled + says so',
    st.source === 'bundled' && geo2.assetDir() === null && /incomplete/.test(st.detail) &&
    !('XRAY_LOCATION_ASSET' in geo2.xrayEnv({ XRAY_LOCATION_ASSET: '/evil' })));
  st = geo2.reset();
  check('L-1 reset-to-bundled removes current+previous',
    st.source === 'bundled' && !fs.existsSync(path.join(tmp, 'geo-assets', 'current')) &&
    !fs.existsSync(path.join(tmp, 'geo-assets', 'previous')));

  /* F2 adversarial M-3 + L-e: case-variant env strip, meta
   * sha256 required, same-size/same-mtime replacement caught. */
  const variantEnv = geo.xrayEnv({ xray_location_asset: '/evil',
    Xray_Location_Asset: '/evil2', XRAY_LOCATION_ASSET: '/evil3', PATH: 'x' });
  check('F2 M-3 xrayEnv strips every case variant when bundled',
    !Object.keys(variantEnv).some((k) => k.toUpperCase() === 'XRAY_LOCATION_ASSET') &&
    variantEnv.PATH === 'x', JSON.stringify(variantEnv));
  check('F2 M-3 v2ray-manager fallback + coreTestPair strip variants (source lock)',
    (src('host/v2ray-manager.js').match(/k\.toUpperCase\(\) === 'XRAY_LOCATION_ASSET'/g) || []).length >= 1 &&
    (src('host/geo-assets.js').match(/toUpperCase\(\) === 'XRAY_LOCATION_ASSET'/g) || []).length >= 2);
  const geoF2Dir = path.join(tmp, 'geo-f2');
  const geoF2 = createGeoAssets({ dir: geoF2Dir, minBytes: 1024,
    httpsImpl: fakeHttpsServing(zip1), sourceSha256: sha256(zip1),
    corePaths: { path: () => null }, spawnImpl: fakeCoreSpawn([], 'ok') });
  await geoF2.update();
  const f2Env = geoF2.xrayEnv({ xray_location_asset: '/evil' });
  check('F2 M-3 updated env: variant gone, canonical key is current/',
    !('xray_location_asset' in f2Env) && f2Env.XRAY_LOCATION_ASSET === geoF2.assetDir());
  /* meta without sha256 -> bundled, never validated-by-absence */
  const metaPath = path.join(geoF2Dir, 'current', 'meta.json');
  const metaGood = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const metaNoSha = JSON.parse(JSON.stringify(metaGood));
  delete metaNoSha.files['geoip.dat'].sha256;
  fs.writeFileSync(metaPath, JSON.stringify(metaNoSha));
  check('F2 L-e meta without per-file sha256 falls back to bundled',
    geoF2.status().source === 'bundled' && geoF2.assetDir() === null &&
    /no valid sha256/.test(geoF2.status().detail), geoF2.status().detail);
  fs.writeFileSync(metaPath, JSON.stringify(metaGood));
  check('F2 L-e restored meta validates again', geoF2.status().source === 'updated');
  /* same-size replacement with restored mtime: ctime/inode in
   * the cache key must defeat the stale digest */
  const geoipPath = path.join(geoF2Dir, 'current', 'geoip.dat');
  const before = fs.statSync(geoipPath);
  fs.writeFileSync(geoipPath, Buffer.alloc(before.size, 0x77));
  fs.utimesSync(geoipPath, before.atime, before.mtime);
  check('F2 L-e same-size/same-mtime replacement re-hashes and refuses',
    geoF2.status().source === 'bundled' && /hash does not match/.test(geoF2.status().detail),
    geoF2.status().detail);
  check('F2 L-e core-test stderr accumulator truncates (source lock)',
    /stderr = \(stderr \+ String\(d\)\)\.slice\(-2000\)/.test(src('host/geo-assets.js')) &&
    !/stderr \+=/.test(src('host/geo-assets.js')));

  /* proc-manager: every xray spawn gets the env; sing-box does not;
   * a renderer-supplied override is stripped when bundled. */
  const spawns = [];
  const fakeChild = () => {
    const c = new EventEmitter();
    c.pid = 4242; c.stdout = new EventEmitter(); c.stderr = new EventEmitter();
    c.stdin = { write: (s, cb) => cb && cb(), end: () => {} };
    c.kill = () => {};
    return c;
  };
  const pm = new ProcManager({
    corePaths: {
      keys: () => ['xray', 'singbox'],
      path: (k) => '/fake/' + k + '.exe',
      exeName: (k) => k + '.exe',
      keyForExePath: (p) => (String(p).endsWith('xray.exe') ? 'xray' : String(p).endsWith('singbox.exe') ? 'singbox' : null),
    },
    geoAssets: geo, // updated pair active in tmp/geo-assets? (reset above hit geo2 same dir) -> bundled now
    spawnImpl: (exe, args, opts) => { spawns.push({ exe, args, opts }); return fakeChild(); },
    log: { log: () => {} }, emit: () => {},
  });
  await pm.start({ name: 'xray', exe: 'xray', args: ['run', '-config', 'stdin:'], stdin: true, env: { XRAY_LOCATION_ASSET: '/evil' } });
  check('L-1 proc-manager xray spawn: renderer override stripped when bundled',
    !('XRAY_LOCATION_ASSET' in spawns[0].opts.env));
  await pm.start({ name: 'xray-speedtest', exe: '/fake/xray.exe', args: ['run', '-config', 'stdin:'], stdin: true });
  check('L-1 proc-manager app scratch spawn also geo-env disciplined',
    !('XRAY_LOCATION_ASSET' in spawns[1].opts.env));
  await pm.start({ name: 'singbox', exe: 'singbox', args: ['run', '-c', 'x.json'], env: { KEEP: '1' } });
  check('L-1 sing-box spawn env untouched', spawns[2].opts.env.KEEP === '1');
  /* Re-activate and prove the updated dir reaches proc spawns. */
  await geo.update();
  await pm.start({ name: 'xray2', exe: 'xray', args: ['run', '-config', 'stdin:'], stdin: true });
  check('L-1 proc-manager xray spawn carries the updated asset dir',
    spawns[3].opts.env.XRAY_LOCATION_ASSET === geo.assetDir());

  /* v2ray-manager throwaway validate spawn env + quota header. */
  const vmSpawns = [];
  const vmgr = createV2rayManager({
    corePaths: { path: (k) => '/fake/' + k + '.exe' },
    geoAssets: geo,
    spawnImpl: fakeCoreSpawn(vmSpawns, 'ok'),
    httpsImpl: fakeHttpsServing(Buffer.from('vless://x'), { 'subscription-userinfo': 'upload=10; download=20; total=100; expire=1893456000' }),
  });
  const fetched = await vmgr.fetchSubscription({ url: 'https://panel.example/sub' });
  check('L-2 host fetchSubscription returns subscription-userinfo header',
    fetched.subscriptionUserinfo === 'upload=10; download=20; total=100; expire=1893456000');
  await vmgr.validateConfig({ configText: JSON.stringify({ outbounds: [{ protocol: 'freedom' }] }) });
  check('L-1 v2ray-manager validate spawn carries the updated asset dir',
    vmSpawns[0].opts.env.XRAY_LOCATION_ASSET === geo.assetDir());
  check('L-1 throwaway ping/speed spawn path applies xraySpawnEnv (source lock)',
    /child = spawnImpl\(exe, args, \{ windowsHide: true, env: xraySpawnEnv\(engine\) \}\)/.test(src('host/v2ray-manager.js')));
  check('L-1 Settings row + routes wired, update is click-only',
    /id = 'geo-update-row'/.test(src('renderer/app.js')) && /geo-reset-row/.test(src('renderer/app.js')) &&
    /applies on the next connect/.test(src('renderer/app.js')) &&
    /\['api', 'geo', 'update'\]/.test(src('host/http-api.js')) &&
    !/geo\.update\(\)/.test(src('main.js')));

  /* ================= L-2 quota ================= */
  const q = EP.parseSubscriptionUserinfo('upload=1073741824; download=1073741824; total=10737418240; expire=1893456000');
  check('L-2 quota parses upload/download/total/expire',
    q.upload === 1073741824 && q.total === 10737418240 && q.expire === 1893456000);
  check('L-2 quota text used/total + expiry (Latin digits)',
    EP.subscriptionQuotaText(q, Date.UTC(2026, 0, 1)) === 'Used 2.00 GB / 10.00 GB · expires 2030-01-01',
    EP.subscriptionQuotaText(q, Date.UTC(2026, 0, 1)));
  check('L-2 expired state named',
    /EXPIRED 2030-01-01/.test(EP.subscriptionQuotaText(q, Date.UTC(2031, 0, 1))));
  check('L-2 total 0 in a real header = unlimited',
    EP.subscriptionQuotaText(EP.parseSubscriptionUserinfo('upload=5; total=0'), 0) === 'Used 5 B / unlimited');
  check('L-2 absent/malformed header = no quota, no text',
    EP.parseSubscriptionUserinfo('') === null && EP.parseSubscriptionUserinfo(null) === null &&
    EP.parseSubscriptionUserinfo('garbage; foo=bar; upload=abc') === null &&
    EP.subscriptionQuotaText(null) === '');
  check('L-2 ms expire normalises, negatives clamp, doubles floor',
    EP.parseSubscriptionUserinfo('expire=1893456000000').expire === 1893456000 &&
    EP.parseSubscriptionUserinfo('upload=-5; download=1.9').upload === 0 &&
    EP.parseSubscriptionUserinfo('upload=-5; download=1.9').download === 1);
  check('F2 L-b huge expire clamps, never NaN date',
    EP.parseSubscriptionUserinfo('upload=1; expire=999999999999999999999').expire === 0 &&
    !/NaN/.test(EP.subscriptionQuotaText(
      EP.parseSubscriptionUserinfo('upload=1; expire=999999999999999999999'))) &&
    !/NaN/.test(EP.subscriptionQuotaText({ upload: 1, total: 0, expire: 99999999999999 })));
  check('F2 L-b card quota prefers the fresher source (record over stale group)',
    EP.pickSubscriptionQuota({ quota: { upload: 1 }, quotaAt: 100 },
      { quota: { upload: 2 }, quotaAt: 200 }).quota.upload === 2 &&
    EP.pickSubscriptionQuota({ quota: { upload: 1 }, quotaAt: 300 },
      { quota: { upload: 2 }, quotaAt: 200 }).quota.upload === 1);
  check('F2 L-b fresher no-header fetch clears, never resurrects stale quota',
    EP.pickSubscriptionQuota({ quota: null, quotaAt: 300 },
      { quota: { upload: 2 }, quotaAt: 200 }).quota === null &&
    EP.pickSubscriptionQuota(null, { quota: { upload: 2 }, updatedAt: 5 }).source === 'record');
  check('L-2 main fetch-text surfaces ONLY subscription-userinfo (source lock)',
    /res\.headers\.get\('subscription-userinfo'\)/.test(src('main.js')) &&
    /headers: userinfo \? \{ 'subscription-userinfo': userinfo \} : \{\}/.test(src('main.js')));

  /* v2ray-subs both fetch paths + group quota (built-in included). */
  const link = 'vless://11111111-2222-3333-4444-555555555555@de.example.net:443?security=tls#DE1';
  let fallbackArmed = false; // arms the host-verb path via the vaulted fallback URL
  global.window.EmberControllers = {
    svc: async (m) => {
      if (m === 'v2ray.fetchSubscription') {
        return { text: link, subscriptionUserinfo: 'upload=1; download=2; total=100; expire=1893456000' };
      }
      throw new Error('bad svc ' + m);
    },
    apiPost: async (p) => {
      if (p === '/api/net/fetch-text') {
        return { ok: true, text: link, headers: { 'subscription-userinfo': 'upload=3; download=4; total=0' } };
      }
      throw new Error('bad apiPost ' + p);
    },
    apiGet: async (p) => (fallbackArmed && /suburlfb%3Abuiltin-/.test(p) ? 'https://panel.example/fallback' : null),
    apiPut: async () => ({}), apiDelete: async () => ({}),
  };
  global.window.localStorage = { getItem: () => null, setItem: () => {} };
  eval(src('renderer/v2ray-subs.js').replace(/\r\n/g, '\n'));
  const S = global.window.EmberV2raySubs;
  const builtin = S.allSubscriptions().find((s) => s.builtin);
  let r = await S.updateSubscription(builtin.id);
  check('L-2 built-in sub quota via fetch-text fallback path',
    r.quota && r.quota.upload === 3 && r.quota.total === 0 &&
    S.subscriptionGroups().find((g) => g.id === builtin.id).quota.upload === 3);
  /* A vaulted fallback URL forces the host verb path
   * (v2ray.fetchSubscription) — quota must arrive from there too. */
  fallbackArmed = true;
  r = await S.updateSubscription(builtin.id);
  check('L-2 quota via host fetchSubscription path (fallback armed)',
    r.quota && r.quota.upload === 1 && r.quota.total === 100 &&
    S.subscriptionGroups().find((g) => g.id === builtin.id).quota.expire === 1893456000);
  fallbackArmed = false;
  /* F2 L-b: failed fetch keeps quota but labels it stale. */
  global.window.EmberControllers.apiPost = async () => { throw new Error('fetch boom'); };
  await rejects('F2 L-b failed fetch still rejects by name',
    () => S.updateSubscription(builtin.id), /fetch boom/);
  const staleGroup = S.subscriptionGroups().find((g) => g.id === builtin.id);
  check('F2 L-b failed fetch leaves quota labelled stale beside the error',
    staleGroup.quota && staleGroup.quotaStale === true &&
    /fetch boom/.test(staleGroup.error || ''), JSON.stringify(staleGroup.quotaStale));
  check('L-2 app persists quota on the record + card meta (source lock)',
    /sub\.quota = fetchedSub\.quota/.test(src('renderer/app.js')) &&
    /rec\.quota = grp\.quota/.test(src('renderer/app.js')) &&
    /pickSubscriptionQuota\(g, quotaRec/.test(src('renderer/app.js')) &&
    /last known/.test(src('renderer/app.js')));
  /* F4 L-b residual: group->record sync must not clobber a
   * fresher record (real helper extracted from app.js). */
  {
    const appSrc = src('renderer/app.js');
    const hStart = appSrc.indexOf('function syncGroupQuotaToRecord');
    const hEnd = appSrc.indexOf('async function syncSubsProfilesToStore', hStart);
    check('F4 L-b sync helper extractable + both sync sites use it',
      hStart >= 0 && hEnd > hStart &&
      (appSrc.match(/if \(syncGroupQuotaToRecord\(grp, rec\)\)/g) || []).length === 2);
    const syncGroupQuotaToRecord = eval(
      '(function (EP) { ' + appSrc.slice(hStart, hEnd) +
      ' return syncGroupQuotaToRecord; })')(EP);
    const staleGrp = { quota: { upload: 1 }, quotaAt: 100, updatedAt: 100 };
    const freshRec = { quota: { upload: 2 }, quotaAt: 200 };
    check('F4 L-b stale group does not clobber fresher record',
      syncGroupQuotaToRecord(staleGrp, freshRec) === false &&
      freshRec.quota.upload === 2 && freshRec.quotaAt === 200);
    const freshGrp = { quota: { upload: 3 }, quotaAt: 300, updatedAt: 300 };
    check('F4 L-b fresher group writes through to the record',
      syncGroupQuotaToRecord(freshGrp, freshRec) === true &&
      freshRec.quota.upload === 3 && freshRec.quotaAt === 300);
    const clearedRec = { quota: null, quotaAt: 400 };
    check('F4 L-b fresher record clear is not resurrected by stale group',
      syncGroupQuotaToRecord(freshGrp, clearedRec) === false &&
      clearedRec.quota === null && clearedRec.quotaAt === 400);
    const clearGrp = { quota: null, quotaAt: 500, updatedAt: 500 };
    const oldRec = { quota: { upload: 9 }, quotaAt: 450 };
    check('F4 L-b fresher group no-header clear writes through',
      syncGroupQuotaToRecord(clearGrp, oldRec) === true &&
      oldRec.quota === null && oldRec.quotaAt === 500);
  }

  /* ================= L-3 Hysteria v1 ================= */
  const hy = EP.parseLink('hysteria://authsentinel@hy.example.net:8443?peer=cdn.example.net&insecure=1&upmbps=20&downmbps=100&obfs=obfssentinel&protocol=udp&alpn=h3#Hy1');
  check('L-3 hysteria:// parses (auth/peer/insecure/up/down/obfs/protocol/alpn)',
    hy.protocol === 'hysteria' && hy.engine === 'singbox' && hy.port === 8443 &&
    hy.params.auth === 'authsentinel' && hy.params.sni === 'cdn.example.net' &&
    hy.params.allowInsecure === true && hy.params.upMbps === 20 && hy.params.downMbps === 100 &&
    hy.params.obfs === 'obfssentinel' && hy.params.hyProtocol === 'udp' && hy.params.alpn === 'h3');
  const hyQ = EP.parseLink('hysteria://hy.example.net:443?auth=qauth&sni=s.example.net&up=10&down=50');
  check('L-3 ?auth= form + sni/up/down aliases + udp default',
    hyQ.params.auth === 'qauth' && hyQ.params.sni === 's.example.net' &&
    hyQ.params.upMbps === 10 && hyQ.params.hyProtocol === 'udp');
  throws('L-3 bad protocol named', () => EP.parseLink('hysteria://h.example.net:443?protocol=quic'), /protocol must be udp/);
  throws('L-3 bad upmbps named', () => EP.parseLink('hysteria://h.example.net:443?upmbps=fast'), /invalid upmbps/);
  const out = EP.buildSingboxConfig(hy, {}).outbounds[0];
  check('L-3 sing-box outbound type hysteria shape',
    out.type === 'hysteria' && out.server === 'hy.example.net' && out.server_port === 8443 &&
    out.up_mbps === 20 && out.down_mbps === 100 && out.obfs === 'obfssentinel' &&
    out.auth_str === 'authsentinel' && out.tls.enabled === true &&
    out.tls.server_name === 'cdn.example.net' && out.tls.insecure === true &&
    JSON.stringify(out.tls.alpn) === '["h3"]', JSON.stringify(out));
  const round = EP.parseLink(EP.buildShareLink(hy));
  check('L-3 share-link round-trip',
    round.protocol === 'hysteria' && round.params.auth === 'authsentinel' &&
    round.params.obfs === 'obfssentinel' && round.params.hyProtocol === 'udp' &&
    round.params.upMbps === 20 && round.params.sni === 'cdn.example.net' && round.name === 'Hy1');
  const clash = EP.parseClashYaml([
    'proxies:',
    '  - name: Hy1Clash',
    '    type: hysteria',
    '    server: hy.example.net',
    '    port: 8443',
    '    auth: clashauth',
    '    up: 20',
    '    down: 100',
    '    obfs: clashobfs',
    '    protocol: faketcp',
    '    sni: cdn.example.net',
    '    skip-cert-verify: true',
    '  - name: Hy2Clash',
    '    type: hysteria2',
    '    server: hy2.example.net',
    '    port: 443',
    '    password: hy2pass',
  ].join('\n'));
  check('L-3 Clash type:hysteria is v1, type:hysteria2 stays v2',
    clash.profiles.length === 2 && clash.profiles[0].protocol === 'hysteria' &&
    clash.profiles[0].params.auth === 'clashauth' && clash.profiles[0].params.hyProtocol === 'faketcp' &&
    clash.profiles[0].params.allowInsecure === true && clash.profiles[1].protocol === 'hysteria2',
    JSON.stringify(clash.errors));
  check('L-3 editor protocol entry + fields',
    EP.PROFILE_PROTOCOLS.includes('hysteria') &&
    EP.profileEditorFields('hysteria').some((f) => f.key === 'auth' && f.secret) &&
    EP.profileEditorFields('hysteria').some((f) => f.key === 'hyProtocol'));
  const blank = EP.blankProfile('hysteria');
  check('L-3 blank profile is singbox/tls/443', blank.engine === 'singbox' && blank.security === 'tls' && blank.port === 443);
  const edited = EP.applyProfileEdits(blank, Object.assign(EP.profileEditorValues(blank), {
    name: 'Edited Hy', address: 'hy.example.net', port: 8443, auth: 'editauth',
    sni: 'cdn.example.net', upMbps: 5, downMbps: 50, hyProtocol: 'udp', obfs: 'editobfs',
  }));
  check('L-3 editor apply + validate + link regen',
    edited.protocol === 'hysteria' && edited.engine === 'singbox' &&
    EP.parseLink(edited.link).params.auth === 'editauth');
  const hyWechat = EP.parseLink('hysteria://a@hy.example.net:443?protocol=wechat-video&upmbps=10&downmbps=10');
  check('L-3 wechat-video parses + round-trips (other clients)', hyWechat.params.hyProtocol === 'wechat-video' &&
    EP.parseLink(EP.buildShareLink(hyWechat)).params.hyProtocol === 'wechat-video');
  throws('L-3 sing-box builder refuses wechat-video by name (udp only)',
    () => EP.buildSingboxConfig(hyWechat, {}), /cannot run \(udp only\)/);
  throws('L-3 missing up/down bandwidth named (sing-box requires it)',
    () => EP.buildSingboxConfig(EP.parseLink('hysteria://a@hy.example.net:443'), {}), /needs up\/down bandwidth/);
  check('L-3 ALPN defaults to hysteria',
    EP.buildSingboxConfig(EP.parseLink('hysteria://a@hy.example.net:443?upmbps=10&downmbps=10'), {}).outbounds[0].tls.alpn[0] === 'hysteria');
  throws('L-3 validate names bad protocol',
    () => EP.validateProfile(Object.assign({}, hy, { params: Object.assign({}, hy.params, { hyProtocol: 'quic' }) })),
    /protocol must be udp/);
  const split = EP.splitProfileSecrets(hy);
  const pubJson = JSON.stringify(split.pub);
  check('L-3 vault-split: auth+obfs+link never in the public half',
    !pubJson.includes('authsentinel') && !pubJson.includes('obfssentinel') && !!split.pub.credRef, pubJson);
  const merged = EP.mergeProfileSecrets(split.pub, split.secrets);
  check('L-3 vault merge restores auth+obfs',
    merged.params.auth === 'authsentinel' && merged.params.obfs === 'obfssentinel');
  const hy2 = EP.parseLink('hy2://hy2pass@hy.example.net:8443?obfs=salamander#Hy2');
  const hy2m = EP.mergeProfileSecrets(...(() => { const s = EP.splitProfileSecrets(hy2); return [s.pub, s.secrets]; })());
  check('L-3 hy2 obfs type name still round-trips through the vault', hy2m.params.obfs === 'salamander');
  check('L-3 dedupe distinguishes auth on one server',
    EP.dedupeProfiles([hy, Object.assign({}, hy, { id: 'x', params: Object.assign({}, hy.params, { auth: 'other' }) })]).profiles.length === 2);

  /* F2 adversarial L-c: hy1 edges. */
  throws('F2 L-c upmbps=0.5 refuses at parse by name (not floor-to-0)',
    () => EP.parseLink('hysteria://a@hy.example.net:443?upmbps=0.5&downmbps=10'),
    /upmbps must be at least 1 Mbps/);
  check('F2 L-c fractional above 1 floors to a usable integer',
    EP.parseLink('hysteria://a@hy.example.net:443?upmbps=20.9&downmbps=10').params.upMbps === 20);
  throws('F2 L-c recv_window=-5 rejected at parse',
    () => EP.parseLink('hysteria://a@hy.example.net:443?upmbps=10&downmbps=10&recv_window=-5'),
    /invalid recv_window/);
  throws('F2 L-c recv_window_conn garbage rejected at parse',
    () => EP.parseLink('hysteria://a@hy.example.net:443?upmbps=10&downmbps=10&recv_window_conn=abc'),
    /invalid recv_window_conn/);
  const hyBase = 'hysteria://a@hy.example.net:443?upmbps=10&downmbps=10';
  check('F2 L-c dedupe keeps hy1 differing only in obfs or bandwidth',
    EP.dedupeProfiles([EP.parseLink(hyBase + '&obfs=x'),
      EP.parseLink(hyBase + '&obfs=y')]).profiles.length === 2 &&
    EP.dedupeProfiles([EP.parseLink(hyBase),
      EP.parseLink('hysteria://a@hy.example.net:443?upmbps=20&downmbps=10')]).profiles.length === 2 &&
    EP.dedupeProfiles([EP.parseLink(hyBase + '&obfs=x'),
      EP.parseLink(hyBase + '&obfs=x')]).profiles.length === 1);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(count + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
