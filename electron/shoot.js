'use strict';
/* Screenshot harness: `xvfb-run -a npm run shoot`
 * Launches the app in --shoot mode (demo state seeded, service not required),
 * visits every screen at 1440x900 and writes PNGs to
 * ~/workspace/ember-app/windows-parity/fidelity/<screen>.png
 *
 * BUILD 2059 Phase 2: the preload bridge is DELETED — the window
 * loads the renderer from the real HTTP API server over loopback
 * (shoot-http.cjs starts it with canned deps), mirroring
 * main.js createWindow; there is no preload and no ipcMain
 * surface left in this harness. */
const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('no-sandbox'); // VM/CI runs as root under xvfb
app.disableHardwareAcceleration();
const fs = require('fs');
const path = require('path');
const { startShootHttpApi } = require('./shoot-http.cjs');
process.env.EMBER_SHOOT = '1';
const OUT = path.join(__dirname, '..', '..', 'windows-parity', 'fidelity');
const SCREENS = ['home', 'home-connected', 'v2ray', 'mozilla', 'lantern',
  'servers', 'settings', 'account'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const { api, port, setWin } = await startShootHttpApi({});
  fs.mkdirSync(OUT, { recursive: true });
  const win = new BrowserWindow({ width: 1440, height: 900, useContentSize: true, backgroundColor: '#050607',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  setWin(win);
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  await win.loadURL('http://127.0.0.1:' + port + '/#/home');
  await sleep(1200);
  for (const s of SCREENS) {
    await win.webContents.executeJavaScript(`location.hash = '#/${s}'`);
    await sleep(650);
    const img = await win.capturePage();
    fs.writeFileSync(path.join(OUT, s + '.png'), img.toPNG());
    console.log('shot', s);
  }
  if (errors.length) console.log('CONSOLE ERRORS:', errors.join(' | '));
  await api.stop();
  app.quit();
});
