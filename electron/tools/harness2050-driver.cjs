'use strict';
/* BUILD 2050 (R-36, study §2.9) — the harness driver: the Node
 * client for the host's test-control surface. It reads the
 * per-run token file beside the host log (written only when
 * the host was launched with EMBER2050_TEST=1), then drives
 * the manager modules' REAL APIs over the loopback listener:
 *   call('proc.start', {...}) / call('tun.state') /
 *   call('warp.register', {...}) / call('mozilla.dashboard', {...})
 * A call that the host refuses resolves {ok:false, error} —
 * the driver never hides a refusal.
 *
 * Library:  const { connect } = require('./harness2050-driver.cjs');
 *           const c = await connect(tokenFile); await c.call(m, p);
 * CLI:      node harness2050-driver.cjs <tokenFile> <method> [paramsJson]
 */
const fs = require('fs');
const http = require('http');

function request(port, token, route, body) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, path: route, method: body == null ? 'GET' : 'POST',
      headers: { 'x-ember-test-token': token, ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } },
      (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          let parsed = null;
          try { parsed = JSON.parse(raw); } catch { /* keep null */ }
          resolve({ status: res.statusCode, body: parsed });
        });
      });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function connect(tokenFile, opts) {
  opts = opts || {};
  const info = JSON.parse(fs.readFileSync(tokenFile, 'utf8'));
  if (!info.port || !info.token) throw new Error('harness driver: token file carries no port/token: ' + tokenFile);
  const client = {
    info,
    async health() { return request(info.port, info.token, '/health', null); },
    async raw(port, token) { return request(port, token, '/health', null); },
    async call(method, params) {
      /* TIER-(B) FIX 3 (CI run 9): a transport rejection here
       * (ECONNRESET / ECONNREFUSED / socket hang up on the
       * /call channel) used to propagate BARE — the lantern
       * leg died with exactly `read ECONNRESET` and no way to
       * tell which call was in flight or which channel reset.
       * A transport failure now names the method in flight
       * and the channel it died on. HTTP-status and ok:false
       * outcomes keep their existing shapes. */
      let r;
      try {
        r = await request(info.port, info.token, '/call', { method, params: params || {} });
      } catch (e) {
        throw new Error('harness driver: ' + method + ' transport failure on the test-control /call channel: ' +
          String((e && e.message) || e));
      }
      if (r.status !== 200) throw new Error('harness driver: test-control HTTP ' + r.status + ': ' + JSON.stringify(r.body));
      return r.body;   // {ok:true, result} | {ok:false, error}
    },
    async callOk(method, params) {
      const r = await client.call(method, params);
      if (!r.ok) throw new Error('harness driver: ' + method + ' refused: ' + r.error);
      return r.result;
    },
  };
  if (!opts.skipHealth) {
    const h = await client.health();
    if (h.status !== 200 || !h.body || !h.body.ok) throw new Error('harness driver: test-control health check failed (HTTP ' + h.status + ')');
  }
  return client;
}

if (require.main === module) {
  (async () => {
    const [, , tokenFile, method, paramsJson] = process.argv;
    if (!tokenFile || !method) { console.error('usage: harness2050-driver.cjs <tokenFile> <method> [paramsJson]'); process.exit(2); }
    const c = await connect(tokenFile);
    const r = await c.call(method, paramsJson ? JSON.parse(paramsJson) : {});
    console.log(JSON.stringify(r, null, 1));
    process.exit(r.ok ? 0 : 1);
  })().catch((e) => { console.error(String((e && e.message) || e)); process.exit(1); });
}

module.exports = { connect };
