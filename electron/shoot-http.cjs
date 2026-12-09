'use strict';
/* Shoot-mode HTTP host (BUILD 2059 Phase 2 consolidation).
 *
 * The preload bridge is DELETED: the renderer reaches the host
 * only through fetch() to the main-process HTTP API server
 * (host/http-api.js) plus the /ws push channel, and the window
 * loads the renderer from that server over loopback — the same
 * shape main.js createWindow uses (MLM main.js:162). The shoot
 * harnesses therefore start the REAL http-api server here with
 * canned deps instead of registering ipcMain handlers the
 * renderer can no longer reach.
 *
 * startShootHttpApi(opts) — opts:
 *   { userDataDir,      // dir holding ember-state.json (created if absent)
 *     initialStore,     // object written as ember-state.json when absent
 *     win,              // BrowserWindow (may be assigned later via setWin)
 *     hostCall,         // override for proc/tun/lantern/killswitch/shell.*
 *     mozillaDashboard, mozillaDashboardStream, mozillaValidate,
 *     tcpPing, fetchText, speedTest, dnsProbe,
 *     meta,             // override for /api/meta
 *     portFileDir }     // dir for the api port file (default: a fresh tmp dir)
 * Resolves { api, port, setWin(win) }. The caller owns api.stop()
 * (shoot harnesses exit via app.quit()/app.exit(), which ends the
 * process; stop() is still called on the normal path).
 *
 * Every other http-api dep gets a shoot-safe stub: the store /
 * secrets are backed by ember-state.json, window controls drive
 * the passed window, and anything the harness cannot answer
 * fails honestly ({ok:false} / {status:0}) instead of hanging. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHttpApi } = require('./host/http-api');

const NOT_IN_SHOOT = 'not in shoot mode';

function readStoreFile(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}
function writeStoreFile(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(state));
  fs.renameSync(file + '.tmp', file);
}

async function startShootHttpApi(opts) {
  const o = opts || {};
  const userDataDir = o.userDataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'ember-shoot-'));
  const storeFile = path.join(userDataDir, 'ember-state.json');
  if (o.initialStore !== undefined && !fs.existsSync(storeFile)) {
    writeStoreFile(storeFile, o.initialStore);
  }
  let win = o.win || null;
  const setWin = (w) => { win = w; };
  const portFileDir = o.portFileDir || fs.mkdtempSync(path.join(os.tmpdir(), 'ember-shoot-api-'));

  const api = createHttpApi({
    log: { log: () => {} },
    rendererDir: path.join(__dirname, 'renderer'),
    portFilePath: path.join(portFileDir, 'ember2059-api.json'),
    hostCall: o.hostCall || (async () => { throw new Error('Ember service unreachable'); }),
    tcpPing: o.tcpPing || (async () => ({ ok: false, error: NOT_IN_SHOOT })),
    fetchText: o.fetchText || (async () => ({ ok: false, error: NOT_IN_SHOOT })),
    mozillaDashboard: o.mozillaDashboard || (async () => ({ status: 0, error: NOT_IN_SHOOT })),
    mozillaDashboardStream: o.mozillaDashboardStream || (async () => ({ status: 0, error: NOT_IN_SHOOT })),
    mozillaValidate: o.mozillaValidate || ((opts2) => ({
      method: String((opts2 && opts2.method) || 'GET').toUpperCase(),
      path: String((opts2 && opts2.path) || ''),
    })),
    speedTest: o.speedTest || (async () => ({ ok: false, error: NOT_IN_SHOOT })),
    dnsProbe: o.dnsProbe || (async () => ({ ok: false, error: NOT_IN_SHOOT })),
    saveTextFile: async () => ({ ok: false, error: NOT_IN_SHOOT }),
    saveDailyReport: async () => ({ ok: false, error: NOT_IN_SHOOT }),
    applyShortcutRoute: () => false,
    storeGet: (key) => {
      const s = readStoreFile(storeFile);
      return key === undefined ? s : s[key];
    },
    storeSet: (key, value) => {
      const s = readStoreFile(storeFile);
      s[key] = value;
      writeStoreFile(storeFile, s);
      return true;
    },
    secretGet: () => null,
    secretSet: () => true,
    secretHas: () => false,
    secretDelete: () => true,
    checkUpdates: o.checkUpdates || (async () => ({ available: false, reason: NOT_IN_SHOOT })),
    shellOpen: () => true,
    meta: o.meta || (() => ({ version: '2.2.0', shoot: true, platform: process.platform, appRoot: path.join(__dirname, '..') })),
    setProtection: () => true,
    backupExport: async () => ({ ok: false, error: NOT_IN_SHOOT }),
    backupImport: async () => ({ ok: false, error: NOT_IN_SHOOT }),
    writeEngineConfig: () => { throw new Error(NOT_IN_SHOOT); },
    prepareMozillaData: async () => ({ ok: true, dataDir: userDataDir, listen: '127.0.0.1:10820' }),
    mozillaRecordedListen: () => null,
    mozillaAdoptRecordedListen: async () => ({ ok: false, base: 'http://127.0.0.1:10820' }),
    mozillaCurrentBase: () => 'http://127.0.0.1:10820',
    mozillaClearSignInStorage: async () => true,
    prepareLanternData: () => ({ ok: true, dataDir: userDataDir }),
    startSignInView: () => { throw new Error(NOT_IN_SHOOT); },
    closeSignInViewById: () => false,
    currentSignInViewId: () => null,
    waitSignInResult: async () => ({ unknown: true }),
    windowMinimize: () => { if (win && !win.isDestroyed()) win.minimize(); return true; },
    windowMaximizeToggle: () => {
      if (!win || win.isDestroyed()) return false;
      if (win.isMaximized()) win.unmaximize(); else win.maximize();
      return win.isMaximized();
    },
    windowClose: () => { if (win && !win.isDestroyed()) win.close(); return true; },
    windowIsMaximized: () => !!(win && !win.isDestroyed() && win.isMaximized()),
    windowStateSnapshot: () => (win && !win.isDestroyed() ? { maximized: win.isMaximized() } : null),
  });
  const started = await api.start();
  return { api, port: started.port, setWin, userDataDir };
}

module.exports = { startShootHttpApi };
