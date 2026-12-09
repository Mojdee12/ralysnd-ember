'use strict';
/* Scaling audit harness (BUILD 2051 scalefix): `xvfb-run -a node_modules/.bin/electron shoot-scale.js`
 * Renders every screen at the CSS sizes a 1440x900 design meets
 * at 100% / 125% / 150% DPI and at large displays, seeded with
 * the owner's data shapes (3 V2Ray configs, one with a 45-char
 * name — the shape that overflowed the route bar on his PC).
 * Per screen it audits, in page coordinates:
 *   - the .stage box must sit INSIDE the viewport (fitStage);
 *   - no element may stick out of the .stage box horizontally;
 *   - .barstat values must not overflow their cells;
 *   - .krow label blocks (.t) must have real width.
 * Writes PNGs + a JSON verdict to
 * ~/workspace/ember-app/windows-parity/scalefix/. Exit code 1
 * when any audit fails.
 *
 * BUILD 2059 Phase 2: the preload bridge is DELETED — the window
 * loads the renderer from the real HTTP API server over loopback
 * (shoot-http.cjs starts it with canned deps), mirroring
 * main.js createWindow; there is no preload and no ipcMain
 * surface left in this harness. */
const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startShootHttpApi } = require('./shoot-http.cjs');

const UD = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-scale-'));
app.setPath('userData', UD);
app.on('window-all-closed', () => {}); // the loop destroys each window on purpose
process.env.EMBER_SHOOT = '1';

/* His data shapes: the demo store, but with the long-named
 * config he actually runs selected for V2Ray. */
const STORE = {
  profiles: [
    { id: 'p1', name: 'Spider-smart-gate-998df6-gw-FF-188.114.98.0', protocol: 'vless', address: '188.114.98.0', port: 443, security: 'reality', engine: 'v2ray', group: 'My servers', ping: 84 },
    { id: 'p2', name: 'Netherlands — Trojan', protocol: 'trojan', address: 'nl.example.net', port: 443, security: 'tls', engine: 'v2ray', group: 'My servers', ping: 96 },
    { id: 'p3', name: 'Plain HTTP proxy', protocol: 'http', address: 'proxy.example.net', port: 8080, security: 'none', engine: 'v2ray', group: 'My servers', ping: 121 },
  ],
  selectedProfileId: 'p1',
  selectedEngine: 'v2ray',
  subscriptions: [],
  settings: {},
};
fs.writeFileSync(path.join(UD, 'ember-state.json'), JSON.stringify(STORE));

const OUT = path.join(__dirname, '..', '..', 'windows-parity', 'scalefix');
const SCREENS = ['home', 'home-connected', 'v2ray', 'mozilla', 'lantern',
  'servers', 'settings', 'account'];
const SIZES = [
  [1440, 900],   // design size, 100%
  [1152, 720],   // 1440x900 panel at 125%
  [960, 600],    // 1440x900 panel at 150%
  [1280, 720],   // 1920x1080 at 150% / 1600x900 at 125%
  [1920, 1080],  // 100% FHD (stage upscale 1.2)
  [2560, 1440],  // QHD 100% (stage upscale clamp 1.5)
];
const sleep = ms => new Promise(r => setTimeout(r, ms));

const AUDIT = `(() => {
  const vw = window.innerWidth, vh = window.innerHeight;
  const out = { vw, vh, problems: [] };
  const stage = document.querySelector('.stage');
  if (!stage) { out.problems.push('no .stage'); return out; }
  const sb = stage.getBoundingClientRect();
  out.stage = { left: sb.left, top: sb.top, width: sb.width, height: sb.height };
  if (sb.left < -1 || sb.top < -1 || sb.right > vw + 1 || sb.bottom > vh + 1) {
    out.problems.push('stage outside viewport: ' + JSON.stringify(out.stage) + ' vs ' + vw + 'x' + vh);
  }
  // Elements escaping the stage horizontally (the owner's
  // overflow class). Text nodes can't be measured; elements can.
  const esc = [];
  stage.querySelectorAll('*').forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    if (r.left < sb.left - 1 || r.right > sb.right + 1) {
      esc.push(el.tagName + '.' + (el.className && el.className.baseVal !== undefined ? '' : String(el.className).split(' ')[0]) +
        ' [' + Math.round(r.left - sb.left) + '..' + Math.round(r.right - sb.left) + ' of ' + Math.round(sb.width) + ']');
    }
  });
  if (esc.length) out.problems.push('outside stage: ' + esc.slice(0, 6).join(' | '));
  // Bar values must fit their cells (scrollable overflow =
  // the CONNECT run-off from the owner's photo).
  document.querySelectorAll('.barstat').forEach(el => {
    if (el.scrollWidth > el.clientWidth + 1) {
      out.problems.push('barstat overflow: "' + el.textContent.trim().slice(0, 40) + '" ' + el.scrollWidth + '>' + el.clientWidth);
    }
  });
  // Settings/engine rows: the label block must have width.
  document.querySelectorAll('.krow').forEach(el => {
    const t = el.querySelector('.t');
    if (t && t.getBoundingClientRect().width < 40) {
      out.problems.push('krow label collapsed: "' + t.textContent.trim().slice(0, 30) + '" w=' + Math.round(t.getBoundingClientRect().width));
    }
  });
  return out;
})()`;

app.whenReady().then(async () => {
  const { api, port, setWin } = await startShootHttpApi({ userDataDir: UD, initialStore: STORE });
  fs.mkdirSync(OUT, { recursive: true });
  const verdict = {};
  let failures = 0;
  for (const [w, h] of SIZES) {
    const win = new BrowserWindow({ width: w, height: h, useContentSize: true, show: false, backgroundColor: '#050607',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    setWin(win);
    await win.loadURL('http://127.0.0.1:' + port + '/#/home');
    await sleep(1100);
    verdict[w + 'x' + h] = {};
    for (const s of SCREENS) {
      try {
        await win.webContents.executeJavaScript(`location.hash = '#/${s}'`);
        await sleep(420);
        const audit = await win.webContents.executeJavaScript(AUDIT);
        verdict[w + 'x' + h][s] = audit.problems;
        if (audit.problems.length) failures++;
        if (['v2ray', 'settings', 'home'].includes(s)) {
          const img = await win.capturePage();
          fs.writeFileSync(path.join(OUT, s + '-' + w + 'x' + h + '.png'), img.toPNG());
        }
        console.log('ok', w + 'x' + h, s, audit.problems.length);
      } catch (e) {
        verdict[w + 'x' + h][s] = ['HARNESS ERROR: ' + (e && e.message)];
        failures++;
        console.log('ERR', w + 'x' + h, s, e && e.message);
      }
    }
    win.destroy();
  }
  fs.writeFileSync(path.join(OUT, 'verdict.json'), JSON.stringify(verdict, null, 2));
  console.log('SCALE AUDIT failures:', failures);
  await api.stop();
  app.exit(failures ? 1 : 0);
});
