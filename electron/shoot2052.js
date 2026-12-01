'use strict';
/* BUILD 2052 (W6) screenshot + overflow harness.
 * Derived from shoot.js (2051) with three additions the
 * owner's verdict demands:
 *   - viewport + deviceScaleFactor are env-driven, so the SAME
 *     15 screens render at 100% (1440x900), 125% (1152x720
 *     @1.25) and 150% (960x600 @1.5) — the effective CSS size
 *     the app sees on a scaled machine;
 *   - an OVERFLOW PROBE runs on every screen: any element whose
 *     box escapes the stage horizontally (the owner's photo:
 *     text clipped at BOTH window edges) is reported by class
 *     + text, and the stage's own scrollWidth vs clientWidth
 *     is compared;
 *   - output lands in windows-parity/fidelity2052/<tag>/.
 * Run: EMBER_SHOOT_W=1152 EMBER_SHOOT_H=720 EMBER_SHOOT_DSF=1.25 \
 *        EMBER_SHOOT_TAG=dpi125 xvfb-run -a npx electron shoot2052.js */
const { app, BrowserWindow, ipcMain } = require('electron');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
function registerHarnessIpc() {
  const f = () => path.join(app.getPath('userData'), 'ember-state.json');
  ipcMain.handle('app:meta', () => ({ version: '2.2.0', shoot: true, platform: process.platform, appRoot: path.join(__dirname, '..') }));
  ipcMain.handle('store:get', (_e, key) => { let s = {}; try { s = JSON.parse(fs.readFileSync(f(), 'utf8')); } catch {} return key ? s[key] : s; });
  ipcMain.handle('store:set', (_e, key, value) => { let s = {}; try { s = JSON.parse(fs.readFileSync(f(), 'utf8')); } catch {} s[key] = value; fs.mkdirSync(path.dirname(f()), { recursive: true }); fs.writeFileSync(f() + '.tmp', JSON.stringify(s)); fs.renameSync(f() + '.tmp', f()); return true; });
  ipcMain.handle('secret:get', () => null);
  ipcMain.handle('secret:set', () => true);
  ipcMain.handle('secret:has', () => false);
  ipcMain.handle('svc:call', () => Promise.reject(new Error('Ember service unreachable')));
  ipcMain.handle('svc:status', () => ({ state: 'absent', error: 'not in shoot mode' }));
  ipcMain.handle('svc:install', () => ({ ok: false, code: null, message: 'not in shoot mode' }));
  ipcMain.handle('net:tcpPing', () => ({ ok: false, error: 'not in shoot mode' }));
  ipcMain.handle('updater:check', () => ({ available: false, reason: 'not checked in shoot mode' }));
  ipcMain.handle('shell:open', () => true);
  ipcMain.on('app:protection', () => {});
}
const fs = require('fs');
const path = require('path');
process.env.EMBER_SHOOT = '1';
const TAG = process.env.EMBER_SHOOT_TAG || 'dpi100';
const OUT = path.join(__dirname, '..', '..', 'windows-parity', 'fidelity2052', TAG);
const W = Number(process.env.EMBER_SHOOT_W || 1440);
const H = Number(process.env.EMBER_SHOOT_H || 900);
const DSF = Number(process.env.EMBER_SHOOT_DSF || 1);
const SCREENS = ['home', 'home-connected', 'v2ray', 'mozilla', 'lantern', 'wireguard',
  'warp', 'emberwarp', 'masque', 'psiphon', 'openvpn', 'urnetwork', 'servers', 'settings', 'account'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PROBE = `(() => {
  const stage = document.querySelector('.stage');
  const out = { stageScrollW: stage ? stage.scrollWidth : -1, stageClientW: stage ? stage.clientWidth : -1, escapers: [] };
  const sr = stage ? stage.getBoundingClientRect() : null;
  if (stage) {
    stage.querySelectorAll('*').forEach(el => {
      const r = el.getBoundingClientRect();
      if (!r.width) return;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      if (r.left < sr.left - 1 || r.right > sr.right + 1) {
        out.escapers.push((el.className && el.className.baseVal !== undefined ? '' : String(el.className || el.tagName)).slice(0, 40) +
          ' :: ' + String(el.textContent || '').trim().slice(0, 40) +
          ' :: L' + Math.round(r.left - sr.left) + ' R' + Math.round(r.right - sr.right));
      }
    });
  }
  return out;
})()`;
app.whenReady().then(async () => {
  registerHarnessIpc();
  fs.mkdirSync(OUT, { recursive: true });
  const win = new BrowserWindow({ width: W, height: H, useContentSize: true, backgroundColor: '#050607',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  /* The window size IS the scaling simulation: on a 1440x900
   * panel, Windows at 125% hands the app 1152x720 CSS pixels,
   * at 150% only 960x600. (DSF env is accepted for future
   * display-factor runs; zoom stays 1 so CSS px == window px.) */
  void DSF;
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  await win.loadFile(path.join(__dirname, 'renderer', 'index.html'), { hash: '/home' });
  await sleep(1200);
  let overflowTotal = 0;
  for (const s of SCREENS) {
    await win.webContents.executeJavaScript(`location.hash = '#/${s}'`);
    await sleep(650);
    const probe = await win.webContents.executeJavaScript(PROBE).catch(e => ({ error: String(e) }));
    if (probe.escapers && probe.escapers.length) {
      overflowTotal += probe.escapers.length;
      console.log('OVERFLOW ' + s + ': ' + probe.escapers.slice(0, 6).join(' | '));
    }
    if (probe.stageScrollW > probe.stageClientW + 1) {
      overflowTotal++;
      console.log('OVERFLOW ' + s + ': stage scrollWidth ' + probe.stageScrollW + ' > clientWidth ' + probe.stageClientW);
    }
    const img = await win.capturePage();
    fs.writeFileSync(path.join(OUT, s + '.png'), img.toPNG());
    console.log('shot', s);
  }
  if (errors.length) console.log('CONSOLE ERRORS:', errors.join(' | '));
  console.log('shoot2052 ' + TAG + ': overflow findings = ' + overflowTotal);
  app.quit();
});
