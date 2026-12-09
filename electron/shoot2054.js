'use strict';
/* BUILD 2054 appearance harness: `xvfb-run -a node_modules/.bin/electron shoot2054.js`
 * Renders the Mozilla screen with a canned core (signed in,
 * three locations) at the CSS sizes a 1440x900 design meets at
 * 100% / 125% / 150% DPI and audits the F1 locations panel:
 *   - the panel spans the rows column (no .krow squeeze);
 *   - the note text gets real width (never one word per line);
 *   - Ping all is fully inside the panel and unclipped;
 *   - every row carries its Ping chip;
 *   - clicking Ping all in the REAL renderer renders results.
 * Writes PNGs + a JSON verdict to
 * ~/workspace/ember-app/windows-parity/shoot2054/. Exit 1 on
 * any failure.
 *
 * BUILD 2059 Phase 2: the preload bridge is DELETED — the window
 * loads the renderer from the real HTTP API server over loopback
 * (shoot-http.cjs starts it), mirroring main.js createWindow.
 * The canned core that used to ride net:httpLocal now rides the
 * mozillaDashboard / mozillaDashboardStream http-api deps: the
 * ping answers as NDJSON stream lines ({code, ping_ms}) exactly
 * as the real core streams them, and the batch leg returns the
 * locations array the renderer's fallback consumer reads. */
const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startShootHttpApi } = require('./shoot-http.cjs');

const UD = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-shoot2054-'));
app.setPath('userData', UD);
app.on('window-all-closed', () => {});
process.env.EMBER_SHOOT = '1';

const STORE = { profiles: [], selectedProfileId: null, selectedEngine: 'mozilla', subscriptions: [], settings: {} };
fs.writeFileSync(path.join(UD, 'ember-state.json'), JSON.stringify(STORE));

const nowSec = () => Math.floor(Date.now() / 1000);
const cannedPing = {};
/* The canned core, as http-api deps. mozillaDashboard answers
 * the batch calls (/api/status, /api/locations, and the
 * /api/locations/ping batch leg with the locations array the
 * renderer's fallback consumer reads); mozillaDashboardStream
 * streams one {code, ping_ms} NDJSON line per location, as the
 * real core does, and merges the measurements into cannedPing
 * so the fresh GET /api/locations after the run shows them. */
function cannedMozillaDashboard(opts) {
  const p = (opts && opts.path) || '';
  const method = (opts && opts.method) || 'GET';
  if (p === '/api/status') return { status: 200, json: {
    accounts: { total: 1 }, active_account: { id: 'a1', email_masked: 'ku****@gmail.com' },
    pass_expires_at: nowSec() + 3600,
    proxy: { upstream: 'muc139.phi.network.mozilla.com' },
    pass: { accepting: true, reason: '', last_error: '' },
    traffic: { up: 0, down: 0, direct_up: 0, direct_down: 0 },
  }, text: '' };
  if (p === '/api/locations') return { status: 200, json: { locations: [
    { code: 'DE', name: 'Germany', servers: ['a', 'b', 'c'], ping_ms: cannedPing.DE || 0 },
    { code: 'NL', name: 'Netherlands', servers: ['a', 'b'], ping_ms: cannedPing.NL || 0 },
    { code: 'US', name: 'United States', servers: ['a'], ping_ms: cannedPing.US || 0 },
  ] }, text: '' };
  if (p === '/api/locations/ping' && method === 'POST') {
    Object.assign(cannedPing, { DE: 12, NL: 34, US: 56 });
    return { status: 200, json: { locations: [
      { code: 'DE', ping_ms: 12 }, { code: 'NL', ping_ms: 34 }, { code: 'US', ping_ms: 56 },
    ] }, text: '' };
  }
  return { status: 200, json: {}, text: '' };
}
async function cannedMozillaDashboardStream(opts, onLine) {
  const codes = ((opts && opts.body && opts.body.codes) || ['DE', 'NL', 'US']);
  const ms = { DE: 12, NL: 34, US: 56 };
  for (const code of codes) {
    const m = ms[code];
    if (m === undefined) continue;
    cannedPing[code] = m;
    onLine(JSON.stringify({ code, ping_ms: m }));
  }
  return { status: 200, streamed: true };
}

const OUT = path.join(__dirname, '..', '..', 'windows-parity', 'shoot2054');
const SIZES = [
  [1440, 900],   // 100%
  [1152, 720],   // 125%
  [960, 600],    // 150%
];
const sleep = ms => new Promise(r => setTimeout(r, ms));

const AUDIT = `(() => {
  const problems = [];
  const panel = document.querySelector('#mozilla-locations');
  if (!panel) { problems.push('locations panel missing'); return { problems }; }
  const pr = panel.getBoundingClientRect();
  const rows = panel.parentElement;
  const rr = rows ? rows.getBoundingClientRect() : null;
  if (rr && pr.width < rr.width * 0.9) problems.push('panel width ' + Math.round(pr.width) + ' < 90% of rows column ' + Math.round(rr.width));
  const note = panel.querySelector('.mozilla-locations-head .ds');
  if (!note) problems.push('panel note missing');
  else {
    const nr = note.getBoundingClientRect();
    const lh = parseFloat(getComputedStyle(note).lineHeight) || 15;
    const lines = nr.height / lh;
    if (nr.width < 180) problems.push('note width collapsed: ' + Math.round(nr.width));
    if (lines > 3.5) problems.push('note wraps to ' + lines.toFixed(1) + ' lines (one-word-per-line class)');
  }
  const ping = panel.querySelector('.mozilla-ping-all');
  if (!ping) problems.push('Ping all chip missing');
  else {
    const br = ping.getBoundingClientRect();
    if (br.left < pr.left - 1 || br.right > pr.right + 1) problems.push('Ping all escapes the panel horizontally');
    if (ping.scrollWidth > ping.clientWidth + 1) problems.push('Ping all text clipped: ' + ping.scrollWidth + '>' + ping.clientWidth);
  }
  const chips = panel.querySelectorAll('.mozilla-ping-one');
  if (chips.length !== 3) problems.push('per-row Ping chips: ' + chips.length + ' (want 3)');
  panel.querySelectorAll('*').forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    if (r.left < pr.left - 1 || r.right > pr.right + 1) {
      problems.push('panel child escapes: ' + String(el.className).split(' ')[0] + ' [' + Math.round(r.left - pr.left) + '..' + Math.round(r.right - pr.left) + ' of ' + Math.round(pr.width) + ']');
    }
  });
  return { problems, panelWidth: Math.round(pr.width) };
})()`;

app.whenReady().then(async () => {
  const { api, port, setWin } = await startShootHttpApi({
    userDataDir: UD,
    initialStore: STORE,
    hostCall: async () => ({ ok: true, running: false, state: 'down' }),
    mozillaDashboard: cannedMozillaDashboard,
    mozillaDashboardStream: cannedMozillaDashboardStream,
  });
  fs.mkdirSync(OUT, { recursive: true });
  const verdict = {};
  let failures = 0;
  for (const [w, h] of SIZES) {
    const win = new BrowserWindow({ width: w, height: h, useContentSize: true, show: false, backgroundColor: '#050607',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    setWin(win);
    await win.loadURL('http://127.0.0.1:' + port + '/#/mozilla');
    await sleep(2800);   // the 2 s status poll paints the panel
    const audit = await win.webContents.executeJavaScript(AUDIT);
    verdict[w + 'x' + h] = audit;
    if (audit.problems.length) failures++;
    console.log('audit', w + 'x' + h, JSON.stringify(audit));
    /* Live click: Ping all must render results in the real renderer. */
    await win.webContents.executeJavaScript(`document.querySelector('#mozilla-locations .mozilla-ping-all').click()`);
    await sleep(900);
    const after = await win.webContents.executeJavaScript(
      `document.querySelector('#mozilla-locations') ? document.querySelector('#mozilla-locations').textContent : ''`);
    const clicked = /12 ms/.test(after);
    verdict[w + 'x' + h].pingClickRendered = clicked;
    if (!clicked) { failures++; console.log('FAIL', w + 'x' + h, 'Ping all click did not render results; panel text:', JSON.stringify(after.slice(0, 300))); }
    const img = await win.capturePage();
    fs.writeFileSync(path.join(OUT, 'mozilla-locations-2054-' + w + 'x' + h + '.png'), img.toPNG());
    win.destroy();
  }
  fs.writeFileSync(path.join(OUT, 'verdict.json'), JSON.stringify(verdict, null, 2));
  console.log(failures ? 'shoot2054: FAILURES=' + failures : 'shoot2054: all green');
  await api.stop();
  app.exit(failures ? 1 : 0);
});
