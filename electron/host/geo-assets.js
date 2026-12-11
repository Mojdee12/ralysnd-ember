'use strict';
/* BUILD 2064 (L-1) — geo user-asset update.
 *
 * geoip.dat/geosite.dat used to refresh only with app releases
 * (scripts/fetch-windows-sidecars.ps1 copies them beside xray.exe;
 * the H-9 lock asserted no XRAY_LOCATION_ASSET override anywhere).
 * This module is the deliberate, narrow exception: a USER-INITIATED
 * update from the pinned patterniha release zip (same release the
 * shipped core is pinned to, so geo data cannot lag or lead the
 * core), verified by SHA-256 before anything is extracted, ONLY
 * the two .dat entries extracted, the pair validated (sizes +
 * per-file hashes + `xray run -test` with a geoip/geosite config
 * when the binary is reachable), then atomically activated under
 * userData/geo-assets/current with the previous generation kept as
 * the rollback copy. Reset-to-bundled deletes both generations.
 *
 * Spawn discipline: xrayEnv() below is the ONE place
 * XRAY_LOCATION_ASSET is SET (v2ray-manager's no-geoAssets
 * fallback only strips it, case-variants included).
 * proc-manager applies it
 * to every xray proc.start (connect, app speed/DNS scratch,
 * renderer throwaway fallback) and v2ray-manager to its throwaway
 * ping/speed/validate spawns, so every Xray spawn reads the same
 * asset dir. When no validated updated pair exists the variable is
 * REMOVED from the child env — the bundled default (assets beside
 * xray.exe) applies, and neither a renderer-supplied env nor an
 * inherited one can point the core at an arbitrary directory. An
 * incomplete/corrupt updated pair (missing file, size/hash drift
 * vs meta.json) falls back to bundled and status() says so.
 *
 * No default network behaviour: nothing here fetches until
 * update() is called from the Settings row. The update applies on
 * the next core start (next connect / ping), never to a running
 * core — the Settings copy says so.
 *
 * Leaves-behind: after quit/reboot only plain data files remain
 * (userData/geo-assets/current + previous: the two .dat files and
 * meta.json). No service, no firewall rule, no tunnel, no
 * auto-connect, no scheduled fetch. A crash mid-update can leave
 * a staging-* directory; it is never activated (status/assetDir
 * ignore it) and the next update/reset removes it.
 *
 * Seams (deps) are injectable for the stub suite: { dir |
 * userDataDir (string or () => string), corePaths, fsImpl,
 * httpsImpl, spawnImpl, now, minBytes, sourceUrl, sourceSha256,
 * sourceVersion }. Defaults are the real modules and the pinned
 * release. */
const nodeFs = require('fs');
const nodePath = require('path');
const nodeHttps = require('https');
const nodeCrypto = require('crypto');
const nodeZlib = require('zlib');
const { spawn: nodeSpawn } = require('child_process');

const GEO_SOURCE_VERSION = 'v26.12.8';
const GEO_SOURCE_URL = 'https://github.com/patterniha/Xray-core/releases/download/v26.12.8/Xray-windows-64.zip';
const GEO_SOURCE_SHA256 = 'c0d2d605b91e4b1ce0c88416303e8725e7bc36caf7309ca23a5ab8ced4e5f639';
const GEO_FILES = ['geoip.dat', 'geosite.dat'];
const MAX_ZIP_BYTES = 64 * 1024 * 1024;
const MAX_DAT_BYTES = 64 * 1024 * 1024;
const MIN_DAT_BYTES = 100 * 1024; // real files are MBs; a stub/truncated pair refuses
const FETCH_TIMEOUT_MS = 120000;
const CORE_TEST_TIMEOUT_MS = 30000;

/* CRC32 (zip entries are verified against the central directory). */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function sha256Hex(buf) {
  return nodeCrypto.createHash('sha256').update(buf).digest('hex');
}

/* extractGeoPair(zipBuf) -> { 'geoip.dat': Buffer, 'geosite.dat': Buffer }
 * Central-directory parse; ONLY exact root entries named geoip.dat /
 * geosite.dat are read — every other entry (xray.exe included) is
 * ignored, so a hostile or repacked zip cannot drop files anywhere.
 * Duplicates, zip64, encryption, unknown compression, CRC/size
 * mismatch and oversize entries all refuse by name. */
function extractGeoPair(zipBuf) {
  const buf = Buffer.isBuffer(zipBuf) ? zipBuf : Buffer.from(zipBuf || []);
  if (buf.length < 22) throw new Error('geo update: the downloaded file is not a zip archive');
  // End of central directory: scan back over the max comment window.
  let eocd = -1;
  const floor = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= floor; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('geo update: the downloaded file is not a zip archive (no end-of-directory)');
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOff = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOff === 0xffffffff || cdSize === 0xffffffff) {
    throw new Error('geo update: zip64 archives are not accepted');
  }
  if (cdOff + cdSize > buf.length) throw new Error('geo update: the zip central directory is truncated');
  const found = {};
  let off = cdOff;
  for (let n = 0; n < count; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) {
      throw new Error('geo update: the zip central directory is corrupt');
    }
    const flags = buf.readUInt16LE(off + 8);
    const method = buf.readUInt16LE(off + 10);
    const crc = buf.readUInt32LE(off + 16);
    const compSize = buf.readUInt32LE(off + 20);
    const rawSize = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    off += 46 + nameLen + extraLen + commentLen;
    if (!GEO_FILES.includes(name)) continue; // everything else is ignored, never extracted
    if (found[name]) throw new Error('geo update: the zip carries ' + name + ' twice — refusing');
    if (flags & 0x1) throw new Error('geo update: ' + name + ' is encrypted in the zip — refusing');
    if (compSize === 0xffffffff || rawSize === 0xffffffff || localOff === 0xffffffff) {
      throw new Error('geo update: zip64 entries are not accepted');
    }
    if (rawSize > MAX_DAT_BYTES) throw new Error('geo update: ' + name + ' exceeds the 64 MiB cap');
    if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== 0x04034b50) {
      throw new Error('geo update: the zip local header for ' + name + ' is corrupt');
    }
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataOff = localOff + 30 + lNameLen + lExtraLen;
    if (dataOff + compSize > buf.length) throw new Error('geo update: ' + name + ' is truncated in the zip');
    const comp = buf.subarray(dataOff, dataOff + compSize);
    let raw;
    if (method === 0) raw = Buffer.from(comp);
    else if (method === 8) {
      try { raw = nodeZlib.inflateRawSync(comp, { maxOutputLength: MAX_DAT_BYTES + 1 }); }
      catch (e) { throw new Error('geo update: ' + name + ' does not inflate (' + e.message + ')'); }
    } else {
      throw new Error('geo update: ' + name + ' uses unsupported zip compression method ' + method);
    }
    if (raw.length !== rawSize) throw new Error('geo update: ' + name + ' size mismatch in the zip');
    if (crc32(raw) !== crc) throw new Error('geo update: ' + name + ' CRC mismatch in the zip');
    found[name] = raw;
  }
  for (const f of GEO_FILES) {
    if (!found[f]) throw new Error('geo update: the zip carries no ' + f + ' — refusing a half pair');
  }
  return found;
}

function createGeoAssets(deps) {
  deps = deps || {};
  const fsImpl = deps.fsImpl || nodeFs;
  const pathImpl = deps.pathImpl || nodePath;
  const httpsImpl = deps.httpsImpl || nodeHttps;
  const spawnImpl = deps.spawnImpl || nodeSpawn;
  const corePaths = deps.corePaths || null;
  const now = typeof deps.now === 'function' ? deps.now : Date.now;
  const minBytes = Number.isInteger(deps.minBytes) && deps.minBytes >= 0 ? deps.minBytes : MIN_DAT_BYTES;
  const sourceUrl = String(deps.sourceUrl || GEO_SOURCE_URL);
  const sourceSha256 = String(deps.sourceSha256 || GEO_SOURCE_SHA256).toLowerCase();
  const sourceVersion = String(deps.sourceVersion || GEO_SOURCE_VERSION);

  function baseDir() {
    if (deps.dir) return String(typeof deps.dir === 'function' ? deps.dir() : deps.dir);
    const ud = typeof deps.userDataDir === 'function' ? deps.userDataDir() : deps.userDataDir;
    if (!ud) return null;
    return pathImpl.join(String(ud), 'geo-assets');
  }
  function currentDir() { const b = baseDir(); return b ? pathImpl.join(b, 'current') : null; }
  function previousDir() { const b = baseDir(); return b ? pathImpl.join(b, 'previous') : null; }

  /* Read + validate one generation dir. Returns
   * { ok, meta, sizes } or { ok:false, reason }. Hashes are cached
   * by (dir, mtime, size) so the 16-concurrent ping spawns do not
   * re-hash MBs per child. */
  const hashCache = new Map();
  function fileSha256(file, st) {
    /* BUILD 2064 fix F2 (adversarial L-e): the cache key carries
     * inode + ctime as well as mtime + size — a same-size
     * replacement with a forged/restored mtime (utimes cannot
     * forge ctime, a rename changes the inode) no longer hits a
     * stale digest. */
    const key = file + '|' + (st.ino || 0) + '|' + (st.ctimeMs || 0) +
      '|' + st.mtimeMs + '|' + st.size;
    const hit = hashCache.get(key);
    if (hit) return hit;
    const digest = sha256Hex(fsImpl.readFileSync(file));
    if (hashCache.size > 8) hashCache.clear();
    hashCache.set(key, digest);
    return digest;
  }
  function readGeneration(dir) {
    if (!dir) return { ok: false, reason: 'no user data directory is wired' };
    let meta = null;
    try { meta = JSON.parse(fsImpl.readFileSync(pathImpl.join(dir, 'meta.json'), 'utf8')); }
    catch { return { ok: false, reason: 'no updated geo data' }; }
    if (!meta || typeof meta !== 'object' || !meta.files) {
      return { ok: false, reason: 'updated geo data metadata is corrupt' };
    }
    const sizes = {};
    for (const f of GEO_FILES) {
      const rec = meta.files[f];
      const file = pathImpl.join(dir, f);
      let st;
      try { st = fsImpl.statSync(file); } catch { return { ok: false, reason: f + ' is missing from the updated pair' }; }
      if (!st.isFile() || st.size < minBytes) {
        return { ok: false, reason: f + ' is too small (' + st.size + ' bytes) to be real geo data' };
      }
      if (!rec || rec.bytes !== st.size) {
        return { ok: false, reason: f + ' size does not match its recorded metadata' };
      }
      /* BUILD 2064 fix F2 (adversarial L-e): a meta.json without
       * a per-file sha256 used to skip hash validation entirely.
       * The hash is REQUIRED — its absence is corrupt metadata,
       * never a pass. */
      if (!rec.sha256 || !/^[0-9a-fA-F]{64}$/.test(String(rec.sha256))) {
        return { ok: false, reason: f + ' metadata carries no valid sha256' };
      }
      if (fileSha256(file, st) !== String(rec.sha256).toLowerCase()) {
        return { ok: false, reason: f + ' hash does not match its recorded metadata' };
      }
      sizes[f] = st.size;
    }
    return { ok: true, meta, sizes };
  }

  function status() {
    const dir = currentDir();
    let gen;
    try { gen = readGeneration(dir); } catch (e) { gen = { ok: false, reason: String((e && e.message) || e) }; }
    if (gen.ok) {
      return {
        source: 'updated', version: String(gen.meta.version || sourceVersion),
        updatedAt: Number(gen.meta.updatedAt) || null,
        geoipBytes: gen.sizes['geoip.dat'], geositeBytes: gen.sizes['geosite.dat'],
        assetDir: dir, coreTest: gen.meta.coreTest || null,
        detail: 'Updated geo data (' + String(gen.meta.version || sourceVersion) + ') is active. ' +
          'It applies on the next connect.',
      };
    }
    const hasMeta = (() => {
      try { return !!dir && fsImpl.existsSync(pathImpl.join(dir, 'meta.json')); } catch { return false; }
    })();
    return {
      source: 'bundled', version: sourceVersion, updatedAt: null,
      geoipBytes: null, geositeBytes: null, assetDir: null, coreTest: null,
      detail: hasMeta
        ? 'The updated geo data is incomplete (' + gen.reason + ') — the bundled geo data is in use. Update again or reset.'
        : 'Bundled geo data (shipped with the app, ' + sourceVersion + ') is in use.',
    };
  }

  /* The validated updated asset dir, or null for bundled. This is
   * the ONLY gate every spawn path consults. */
  function assetDir() {
    /* Never throws into a spawn path: any filesystem surprise
     * means bundled, not a failed connect. */
    try {
      const dir = currentDir();
      return readGeneration(dir).ok ? dir : null;
    } catch { return null; }
  }

  /* xrayEnv(baseEnv) -> env for an Xray child: the validated
   * updated dir when present, the variable stripped otherwise. */
  function xrayEnv(baseEnv) {
    const env = Object.assign({}, baseEnv || {});
    /* BUILD 2064 fix F2 (adversarial M-3): Windows environment
     * names are case-insensitive — strip EVERY case variant
     * (xray_location_asset, Xray_Location_Asset, ...) before
     * setting the one canonical key, or a lowercase inherited /
     * renderer-supplied variant survives and races it. */
    for (const k of Object.keys(env)) {
      if (k.toUpperCase() === 'XRAY_LOCATION_ASSET') delete env[k];
    }
    const dir = assetDir();
    if (dir) env.XRAY_LOCATION_ASSET = dir;
    return env;
  }

  function fetchZip(url, hopsLeft) {
    return new Promise((resolve, reject) => {
      let u;
      try { u = new URL(url); } catch { return reject(new Error('geo update: bad source URL')); }
      if (u.protocol !== 'https:') return reject(new Error('geo update: refusing a non-https source'));
      const host = u.hostname.toLowerCase();
      if (!(host === 'github.com' || host.endsWith('.githubusercontent.com'))) {
        return reject(new Error('geo update: refusing unexpected download host ' + host));
      }
      const req = httpsImpl.get(url, {
        timeout: FETCH_TIMEOUT_MS,
        headers: { 'User-Agent': 'Ralysnd-Ember/2064' },
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers && res.headers.location) {
          res.resume();
          if (hopsLeft <= 0) return reject(new Error('geo update: too many redirects'));
          return resolve(fetchZip(new URL(res.headers.location, url).toString(), hopsLeft - 1));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error('geo update: download failed with HTTP ' + res.statusCode + ' from ' + host));
        }
        const chunks = [];
        let size = 0;
        res.on('data', (d) => {
          size += d.length;
          if (size > MAX_ZIP_BYTES) { res.destroy(); reject(new Error('geo update: download exceeds the 64 MiB cap')); }
          else chunks.push(d);
        });
        res.once('end', () => resolve(Buffer.concat(chunks)));
        res.once('error', reject);
      });
      req.once('timeout', () => req.destroy(new Error('geo update: download timed out')));
      req.once('error', reject);
    });
  }

  /* `xray run -test` over a config that actually loads both files
   * (geoip:ir + geosite:category-ir — the categories the shipped
   * bypass-iran preset emits, proven present in this release).
   * Resolves 'passed' | 'skipped-no-binary'; rejects by name when
   * the binary runs and refuses the pair. */
  function coreTestPair(dir) {
    let exe = null;
    try { exe = corePaths && typeof corePaths.path === 'function' ? corePaths.path('xray') : null; }
    catch { exe = null; }
    if (!exe) return Promise.resolve('skipped-no-binary');
    const cfg = {
      log: { loglevel: 'error' },
      inbounds: [{ tag: 'socks-in', listen: '127.0.0.1', port: 10808, protocol: 'socks' }],
      outbounds: [{ tag: 'direct', protocol: 'freedom' }],
      routing: { rules: [
        { type: 'field', ip: ['geoip:ir'], outboundTag: 'direct' },
        { type: 'field', domain: ['geosite:category-ir'], outboundTag: 'direct' },
      ] },
    };
    const tmp = pathImpl.join(dir, 'geo-test-config.json');
    try { fsImpl.writeFileSync(tmp, JSON.stringify(cfg), { encoding: 'utf8', mode: 0o600 }); }
    catch (e) { return Promise.reject(new Error('geo update: could not write the core test config (' + e.message + ')')); }
    return new Promise((resolve, reject) => {
      let child;
      try {
        child = spawnImpl(exe, ['run', '-test', '-config', tmp], {
          windowsHide: true,
          env: (() => {
            /* M-3: same case-variant strip as xrayEnv — a
             * lowercase inherited variant must not race the
             * staging dir on Windows. */
            const e = Object.assign({}, process.env);
            for (const k of Object.keys(e)) {
              if (k.toUpperCase() === 'XRAY_LOCATION_ASSET') delete e[k];
            }
            e.XRAY_LOCATION_ASSET = dir;
            return e;
          })(),
        });
      } catch (e) {
        try { fsImpl.unlinkSync(tmp); } catch { /* gone */ }
        if (e && e.code === 'ENOENT') return resolve('skipped-no-binary');
        return reject(new Error('geo update: could not start the Xray core test (' + e.message + ')'));
      }
      let stderr = '';
      /* BUILD 2064 fix F2 (adversarial L-e): truncate the
       * ACCUMULATOR, not just each chunk — `+= slice(-2000)`
       * grew without bound on a chatty core. */
      if (child.stderr) child.stderr.on('data', (d) => { stderr = (stderr + String(d)).slice(-2000); });
      if (child.stdout) child.stdout.on('data', (d) => { stderr = (stderr + String(d)).slice(-2000); });
      const timer = setTimeout(() => {
        try { child.kill(); } catch { /* gone */ }
        cleanup();
        reject(new Error('geo update: the Xray core test timed out'));
      }, CORE_TEST_TIMEOUT_MS);
      let settled = false;
      const cleanup = () => { clearTimeout(timer); try { fsImpl.unlinkSync(tmp); } catch { /* gone */ } };
      child.once('error', (e) => {
        if (settled) return; settled = true; cleanup();
        if (e && e.code === 'ENOENT') return resolve('skipped-no-binary');
        reject(new Error('geo update: could not start the Xray core test (' + e.message + ')'));
      });
      child.once('close', (code) => {
        if (settled) return; settled = true; cleanup();
        if (code === 0) return resolve('passed');
        reject(new Error('geo update: the Xray core rejected the downloaded geo data (exit ' + code + ')' +
          (stderr.trim() ? ': ' + stderr.trim().slice(0, 300) : '') + ' — the previous geo data stays active'));
      });
    });
  }

  function removeTree(dir) {
    if (!dir) return;
    try { fsImpl.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
  function sweepStaging(base) {
    try {
      for (const name of fsImpl.readdirSync(base)) {
        if (/^staging-/.test(name)) removeTree(pathImpl.join(base, name));
      }
    } catch { /* no base dir yet */ }
  }

  let updateInFlight = null;
  function update() {
    if (updateInFlight) return updateInFlight;
    const run = updateOnce();
    updateInFlight = run;
    const clear = () => { if (updateInFlight === run) updateInFlight = null; };
    run.then(clear, clear);
    return run;
  }
  async function updateOnce() {
    const base = baseDir();
    if (!base) throw new Error('geo update: no user data directory is wired in this build');
    const zip = await fetchZip(sourceUrl, 5);
    const digest = sha256Hex(zip);
    if (digest !== sourceSha256) {
      throw new Error('geo update: the downloaded zip does not match the pinned SHA-256 — refusing it, previous geo data stays active');
    }
    const pair = extractGeoPair(zip);
    for (const f of GEO_FILES) {
      if (pair[f].length < minBytes) {
        throw new Error('geo update: ' + f + ' is too small (' + pair[f].length + ' bytes) to be real geo data — refusing');
      }
    }
    fsImpl.mkdirSync(base, { recursive: true });
    sweepStaging(base);
    const staging = pathImpl.join(base, 'staging-' + process.pid + '-' + nodeCrypto.randomBytes(6).toString('hex'));
    fsImpl.mkdirSync(staging, { recursive: true });
    try {
      const files = {};
      for (const f of GEO_FILES) {
        fsImpl.writeFileSync(pathImpl.join(staging, f), pair[f]);
        files[f] = { bytes: pair[f].length, sha256: sha256Hex(pair[f]) };
      }
      const coreTest = await coreTestPair(staging);
      const meta = {
        version: sourceVersion, sourceUrl, zipSha256: digest,
        updatedAt: now(), coreTest, files,
      };
      fsImpl.writeFileSync(pathImpl.join(staging, 'meta.json'), JSON.stringify(meta, null, 1), 'utf8');
      /* Atomic activate: current -> swap-old, staging -> current,
       * swap-old -> previous (replacing the older rollback). Any
       * failure before staging lands restores the old current. */
      const cur = currentDir();
      const prev = previousDir();
      const swapOld = pathImpl.join(base, 'staging-old-' + nodeCrypto.randomBytes(6).toString('hex'));
      let movedOld = false;
      try {
        if (fsImpl.existsSync(cur)) { fsImpl.renameSync(cur, swapOld); movedOld = true; }
        fsImpl.renameSync(staging, cur);
      } catch (e) {
        if (movedOld && !fsImpl.existsSync(cur)) {
          try { fsImpl.renameSync(swapOld, cur); } catch { /* status falls back to bundled */ }
        }
        throw new Error('geo update: could not activate the new geo data (' + e.message + ') — previous geo data stays active');
      }
      if (movedOld) {
        removeTree(prev);
        try { fsImpl.renameSync(swapOld, prev); } catch { removeTree(swapOld); }
      }
      hashCache.clear();
      const st = status();
      if (st.source !== 'updated') {
        throw new Error('geo update: the activated geo data did not validate (' + st.detail + ')');
      }
      return Object.assign({}, st, { coreTest });
    } finally {
      removeTree(staging); // no-op once renamed to current
    }
  }

  function reset() {
    /* Known residual (adversarial L-e, noted): a reset landing
     * between a spawn path's assetDir() read and the core start
     * can delete `current` under that one spawn — the connect
     * fails by name and the next start uses bundled. Fail-safe
     * (no leak, no wrong assets); closing it needs spawn-owner
     * coordination this module does not have. */
    if (updateInFlight) throw new Error('geo update is in progress — wait for it to finish before resetting');
    const base = baseDir();
    if (base) {
      removeTree(currentDir());
      removeTree(previousDir());
      sweepStaging(base);
    }
    hashCache.clear();
    return status();
  }

  return { status, update, reset, assetDir, xrayEnv };
}

module.exports = {
  createGeoAssets, extractGeoPair, crc32,
  GEO_SOURCE_VERSION, GEO_SOURCE_URL, GEO_SOURCE_SHA256, GEO_FILES,
};
