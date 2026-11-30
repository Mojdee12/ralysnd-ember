'use strict';
/* BUILD 2050 — Workstream C stub locks: warp-manager
 * (R-22/R-23, migration §2.7 checklist, 10 items). HTTP is a
 * scripted seam — every tier assertion counts its calls. The
 * store is a real temp file; the registration body is diffed
 * field-by-field against the fixture RECONSTRUCTED FROM THE
 * 2049 GO BODY (warp.go mint) — honestly a reconstruction from
 * the Go source, NOT a captured 2049 fixture (fix round 1,
 * W-3) — and confText() is diffed against the renderer's own
 * builder (controllers.js warpConfigFromProfile, mirrored
 * below from source). Exit code is the gate. */
const fs = require('fs');
const os = require('os');
const path = require('path');

const hostDir = path.join(__dirname, '..', 'host');
const { WarpManager, confText, registrationBody, formatTos, defaultKeygen,
  WARP_API_BASE } = require(path.join(hostDir, 'warp-manager'));
const { fileProtectionProof, fixtureCases } = require(path.join(__dirname, 'protection-proof.cjs'));

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const captureLog = () => { const lines = []; return { lines, log: (l) => lines.push(String(l)),
  text: () => lines.join('\n') }; };

const FIXED_KEYS = { privateKey: 'cHJpdmF0ZS1rZXktMzItYnl0ZXMtZmFrZS0wMDAwMDE=', publicKey: 'cHVibGljLWtleS0zMi1ieXRlcy1mYWtlLTAwMDAwMDE=' };
const fixedRandom = (n) => Buffer.alloc(n, 0xab);
const fixedNow = () => new Date(2026, 10, 30, 12, 34, 56, 789);

const REG_REPLY = {
  id: 'dev-123', token: 'tok-abc', warp_enabled: false,
  account: { id: 'acc-1', license: 'lic-1' },
  config: {
    client_id: 'cid-1',
    peers: [{ public_key: 'peer-key', endpoint: { host: 'engage.cloudflareclient.com:2408' } }],
    interface: { addresses: { v4: '172.16.0.2', v6: '2606:4700:110:8a36::2' } },
  },
};
function scriptedHttp(script) {
  const calls = [];
  const httpDo = async (req) => {
    calls.push(req);
    const next = script.shift();
    if (!next) throw new Error('unscripted HTTP call ' + req.method + ' ' + req.url);
    return next;
  };
  return { calls, httpDo };
}
const ok200 = (obj) => ({ status: 200, bodyText: JSON.stringify(obj) });
function recordingProtector() {
  const rec = { securedAtCall: [], securedPaths: [] };
  return { rec,
    secureFile(p) { rec.securedAtCall.push({ path: p, existed: fs.existsSync(p) }); rec.securedPaths.push(p); return null; },
    secureDir() { return null; },
    /* CI fix 2: FAITHFUL double — protected only for a path
     * secureFile was applied to, or for the rename destination
     * of a secured staged temp (the DACL travels with the
     * rename, exactly as on a real volume). */
    verifyProtected(p) {
      const viaRename = rec.securedPaths.some((s) => s.startsWith(p + '.tmp-'));
      return { known: true, protected: rec.securedPaths.includes(p) || viaRename };
    } };
}
function tmpStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'warp2050-'));
  return path.join(dir, 'warp.json');
}
function makeMgr(store, httpDo, log, prot) {
  return new WarpManager({ store, httpDo, log: log || captureLog(),
    keygen: () => FIXED_KEYS, randomBytes: fixedRandom,
    protector: prot || recordingProtector(), now: fixedNow });
}
const BASE_PROFILE = {
  privateKey: 'PK', publicKey: 'PUB', addressV4: '172.16.0.2', addressV6: '2606:4700:110::2',
  peerPublicKey: 'PEER', endpoint: 'engage.cloudflareclient.com:2408',
  awgJc: 5, awgJmin: 40, awgJmax: 70,
};
/* The renderer's builder, mirrored from controllers.js
 * warpConfigFromProfile (source-read, not imported — the
 * renderer is out of this lane; the mirror is the fixture). */
function rendererWarpConfig(p) {
  const addr = [p.addressV4 ? p.addressV4 + '/32' : null, p.addressV6 ? p.addressV6 + '/128' : null]
    .filter(Boolean).join(', ');
  const lines = ['[Interface]', 'PrivateKey = ' + (p.privateKey || ''), 'Address = ' + addr, 'DNS = 1.1.1.1'];
  if (p.awgJc !== undefined && p.awgJc !== null) lines.push('Jc = ' + p.awgJc);
  if (p.awgJmin !== undefined && p.awgJmin !== null) lines.push('Jmin = ' + p.awgJmin);
  if (p.awgJmax !== undefined && p.awgJmax !== null) lines.push('Jmax = ' + p.awgJmax);
  lines.push('', '[Peer]', 'PublicKey = ' + (p.peerPublicKey || ''),
    'Endpoint = ' + (p.endpoint || ''), 'AllowedIPs = 0.0.0.0/0, ::/0', '');
  return lines.join('\n');
}

async function main() {
  /* ---- §2.7 item 1: Verified tier — zero network calls ---- */
  {
    const store = tmpStore();
    fs.writeFileSync(store, JSON.stringify(Object.assign({}, BASE_PROFILE, { warpEnabled: true })));
    const { calls, httpDo } = scriptedHttp([]);
    const log = captureLog();
    const mgr = makeMgr(store, httpDo, log);
    const p1 = await mgr.register(false);
    ok(calls.length === 0, 'WARP verified tier: register(false) makes zero network calls');
    ok(p1.identitySource === 'verified', 'WARP verified tier provenance is verified');
    const p2 = await mgr.register(true);
    ok(calls.length === 0 && p2.identitySource === 'verified',
      'WARP verified tier: force does not break register-once');
    ok(log.text().includes('stored identity reused, no network registration performed'),
      'WARP verified tier log line carries the warp.go wording');
  }

  /* ---- §2.7 item 2: Probeable tier — exactly one PATCH ---- */
  {
    const store = tmpStore();
    fs.writeFileSync(store, JSON.stringify(Object.assign({}, BASE_PROFILE,
      { deviceId: 'dev-123', token: 'tok-abc' })));
    const { calls, httpDo } = scriptedHttp([ok200({ warp_enabled: true })]);
    const log = captureLog();
    const mgr = makeMgr(store, httpDo, log);
    const p = await mgr.register(false);
    ok(calls.length === 1 && calls[0].method === 'PATCH', 'WARP probeable tier: exactly one PATCH probe');
    ok(calls[0].url === WARP_API_BASE + '/reg/dev-123', 'WARP PATCH targets {base}/reg/{deviceId}');
    ok(calls[0].headers.Authorization === 'Bearer tok-abc', 'WARP PATCH carries the Bearer token');
    ok(calls[0].body === '{"warp_enabled":true}', 'WARP PATCH body is {"warp_enabled":true}');
    ok(p.identitySource === 'probed' && p.warpEnabled === true, 'WARP probed provenance + marker on the result');
    const onDisk = JSON.parse(fs.readFileSync(store, 'utf8'));
    ok(onDisk.warpEnabled === true, 'WARP probe success persists the marker through the staged write');
    ok(!('identitySource' in onDisk), 'WARP provenance never reaches disk');
    ok(log.text().includes('stored identity verified by PATCH probe, warp_enabled confirmed'),
      'WARP probe-success log line carries the warp.go wording');
    const again = await mgr.register(false);
    ok(calls.length === 1 && again.identitySource === 'verified',
      'WARP after the probe the identity is verified (no second probe)');
  }

  /* ---- probe failure → exactly one re-mint ---- */
  {
    const store = tmpStore();
    fs.writeFileSync(store, JSON.stringify(Object.assign({}, BASE_PROFILE,
      { deviceId: 'dev-old', token: 'tok-old' })));
    const { calls, httpDo } = scriptedHttp([
      { status: 500, bodyText: 'no' }, ok200(REG_REPLY), ok200({ warp_enabled: true })]);
    const log = captureLog();
    const mgr = makeMgr(store, httpDo, log);
    const p = await mgr.register(false);
    ok(calls.length === 3 && calls[0].method === 'PATCH' && calls[1].method === 'POST' && calls[2].method === 'PATCH',
      'WARP probe failure falls through to exactly one re-mint (PATCH probe, POST, enabling PATCH)');
    ok(p.identitySource === 'reminted', 'WARP probe-failure provenance is reminted');
    ok(log.text().includes('re-minting once'), 'WARP probe-failure log line carries "re-minting once"');
  }

  /* ---- §2.7 item 3: Unverifiable tier — one re-mint; failure leaves the store byte-unchanged ---- */
  {
    const store = tmpStore();
    const legacy = JSON.stringify(BASE_PROFILE);   // no deviceId/token, no marker (the 2047 shape)
    fs.writeFileSync(store, legacy);
    const { calls, httpDo } = scriptedHttp([{ status: 503, bodyText: 'down' }]);
    const log = captureLog();
    const mgr = makeMgr(store, httpDo, log);
    let err = '';
    try { await mgr.register(false); } catch (e) { err = e.message; }
    ok(/registration refused \(HTTP 503\)/.test(err), 'WARP unverifiable heal failure surfaces', err);
    ok(calls.length === 1 && calls[0].method === 'POST', 'WARP unverifiable tier attempted exactly one mint');
    ok(fs.readFileSync(store, 'utf8') === legacy, 'WARP failed heal leaves the old store byte-unchanged');
    ok(log.text().includes('re-minting once'), 'WARP unverifiable log line carries "re-minting once"');
  }

  /* ---- §2.7 item 4: fail-closed mint ---- */
  {
    const store = tmpStore();
    const reply = JSON.parse(JSON.stringify(REG_REPLY));
    delete reply.id; delete reply.token;
    const { httpDo } = scriptedHttp([ok200(reply)]);
    const mgr = makeMgr(store, httpDo);
    let err = '';
    try { await mgr.register(false); } catch (e) { err = e.message; }
    ok(/carries no device id\/token/.test(err), 'WARP warp_enabled=false with no id/token fails the registration', err);
    ok(!fs.existsSync(store), 'WARP fail-closed mint stores nothing');
  }

  /* ---- explicit warp_enabled=true skips the mint PATCH ---- */
  {
    const store = tmpStore();
    const reply = JSON.parse(JSON.stringify(REG_REPLY));
    reply.warp_enabled = true;
    const { calls, httpDo } = scriptedHttp([ok200(reply)]);
    const mgr = makeMgr(store, httpDo);
    const p = await mgr.register(false);
    ok(calls.length === 1 && calls[0].method === 'POST', 'WARP explicit warp_enabled=true mint sends no PATCH');
    ok(p.identitySource === 'minted' && p.warpEnabled === true, 'WARP fresh mint provenance is minted');
    const again = await mgr.register(false);
    ok(calls.length === 1 && again.identitySource === 'verified', 'WARP minted identity is register-once afterwards');
  }

  /* ---- §2.7 item 9/10: the registration body fixture + target ---- */
  {
    const store = tmpStore();
    const { calls, httpDo } = scriptedHttp([ok200(REG_REPLY), ok200({ warp_enabled: true })]);
    const mgr = makeMgr(store, httpDo);
    await mgr.register(false);
    const post = calls[0];
    ok(post.url === 'https://api.cloudflareclient.com/v0a2158/reg', 'WARP registration target is the v0a2158 /reg');
    ok(post.headers['User-Agent'] === 'okhttp/3.12.1' && post.headers['Content-Type'] === 'application/json',
      'WARP registration headers match the official client');
    const body = JSON.parse(post.body);
    const wantKeys = ['fcm_token', 'install_id', 'key', 'key_type', 'locale', 'model',
      'os_version', 'serial_number', 'tos', 'tunnel_type'];
    ok(JSON.stringify(Object.keys(body).sort()) === JSON.stringify(wantKeys),
      'WARP registration body field set is identical to the 2049 Go body', Object.keys(body).join(','));
    ok(body.key === FIXED_KEYS.publicKey, 'WARP body key is the minted public key');
    ok(body.install_id === '' && body.fcm_token === '' && body.os_version === '', 'WARP body empty fields match');
    ok(body.model === 'PC' && body.key_type === 'curve25519' && body.tunnel_type === 'wireguard' && body.locale === 'en_US',
      'WARP body model/key_type/tunnel_type/locale match');
    ok(body.serial_number === 'abababababababab', 'WARP body serial_number is the random serial hex');
    ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/.test(body.tos) && !body.tos.endsWith('Z'),
      'WARP body tos is local time with a numeric offset, never Z', body.tos);
    ok(formatTos(fixedNow()) === body.tos, 'WARP tos formatter reproduces the body value');
    const direct = registrationBody('K', 's', fixedNow());
    ok(direct.key === 'K' && direct.serial_number === 's', 'WARP registrationBody builder is the mint path');
  }

  /* ---- §2.7 item 5: stored() validation + junk-only backfill ---- */
  {
    const store = tmpStore();
    fs.writeFileSync(store, JSON.stringify({ privateKey: 'PK', peerPublicKey: 'PEER', addressV4: '172.16.0.2' }));
    const mgr = makeMgr(store, async () => { throw new Error('no net'); });
    let err = '';
    try { mgr.stored(); } catch (e) { err = e.message; }
    ok(/incomplete/.test(err), 'WARP stored() treats a store missing the endpoint as absent', err);
    fs.writeFileSync(store, JSON.stringify(BASE_PROFILE));
    const p = mgr.stored();
    ok(p.awgJc === 5 && p.awgJmin === 40 && p.awgJmax === 70,
      'WARP legacy store backfilled with exactly Jc=5/Jmin=40/Jmax=70');
    ok(!('awgS1' in p) && !('awgH1' in p) && !('awgJc' in p && p.awgS2 !== undefined),
      'WARP backfill is junk-only (no S/H params)');
  }

  /* ---- §2.7 item 6: store write discipline + converge ---- */
  {
    const store = tmpStore();
    const prot = recordingProtector();
    const { httpDo } = scriptedHttp([ok200(REG_REPLY), ok200({ warp_enabled: true })]);
    const mgr = makeMgr(store, httpDo, captureLog(), prot);
    await mgr.register(false);
    ok(prot.rec.securedAtCall.length === 1 && prot.rec.securedAtCall[0].existed &&
       prot.rec.securedAtCall[0].path.includes('warp.json.tmp-'),
      'WARP persist tightens the DACL on the staged temp file while staged');
    ok(!fs.readdirSync(path.dirname(store)).some((n) => n.includes('.tmp-')),
      'WARP no temp residue remains after the rename');
    /* CI fix 2: platform-honest protection proof — POSIX proves
     * mode 0600; win32 proves the store's protected DACL via the
     * protector's verify (the DACL was pinned on the staged temp
     * and travels with the rename). Both branches can fail. */
    ok(fileProtectionProof({ platform: process.platform, mode: fs.statSync(store).mode,
      verify: () => prot.verifyProtected(store, 'file') }),
      'WARP store protection proven (mode 0600 on POSIX; verified protected DACL on Windows)');
    for (const [name, got, want] of fixtureCases()) {
      ok(got === want, 'WARP protection-proof fixture: ' + name, 'got ' + got);
    }
    /* residue sweep + DACL re-apply, exposed for converge-on-start */
    fs.writeFileSync(store + '.tmp-dead1', 'x');
    fs.writeFileSync(store + '.tmp-dead2', 'x');
    const before = prot.rec.securedAtCall.length;
    const res = mgr.converge();
    ok(res.swept === 2 && !fs.existsSync(store + '.tmp-dead1'), 'WARP converge sweeps warp.json.tmp* residue');
    ok(res.daclReapplied === true && prot.rec.securedAtCall.length === before + 1 &&
       prot.rec.securedAtCall[before].path === store,
      'WARP converge re-applies the DACL to the store itself');
  }

  /* ---- §2.7 item 7: confText field-identity with the renderer mint ---- */
  {
    ok(confText(BASE_PROFILE) === rendererWarpConfig(BASE_PROFILE),
      'WARP confText() is field-identical to the renderer builder (with v6)');
    const v4only = Object.assign({}, BASE_PROFILE); delete v4only.addressV6;
    ok(confText(v4only) === rendererWarpConfig(v4only),
      'WARP confText() is field-identical to the renderer builder (v4 only)');
    ok(confText(BASE_PROFILE).includes('DNS = 1.1.1.1\n'), 'WARP confText carries DNS = 1.1.1.1');
    ok(confText(BASE_PROFILE).startsWith('[Interface]\nPrivateKey = PK\nAddress = 172.16.0.2/32, 2606:4700:110::2/128\n'),
      'WARP confText field order matches the canonical mint');
  }

  /* ---- §2.7 item 8 (manager half): explicit replace re-mints a verified identity ---- */
  {
    const store = tmpStore();
    fs.writeFileSync(store, JSON.stringify(Object.assign({}, BASE_PROFILE, { warpEnabled: true })));
    const { calls, httpDo } = scriptedHttp([ok200(REG_REPLY), ok200({ warp_enabled: true })]);
    const log = captureLog();
    const mgr = makeMgr(store, httpDo, log);
    const p = await mgr.register(false, true);
    ok(calls.length === 2 && p.identitySource === 'reminted', 'WARP explicit replace re-mints despite the marker');
    ok(log.text().includes('explicit replace requested'), 'WARP replace log line carries "explicit replace requested"');
    const p2 = await mgr.register({ force: false, replace: false });
    ok(p2.identitySource === 'verified' && calls.length === 2, 'WARP params-object register shape works');
  }

  /* ---- default keygen shape ---- */
  {
    const k = defaultKeygen();
    ok(Buffer.from(k.privateKey, 'base64').length === 32 && Buffer.from(k.publicKey, 'base64').length === 32,
      'WARP default keygen mints 32-byte X25519 keys');
  }

  console.log('--- warp2050: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
