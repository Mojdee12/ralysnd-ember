'use strict';
/* Extract-and-execute the real main.js host functions (BUILD 2059
 * Phase 2 consolidation).
 *
 * The ipcMain edge is DELETED: main.js registers no handlers any
 * more, so suites that used to load main.js under an Electron
 * stub and call handlers['...'] cannot reach the host that way.
 * The host functions themselves are unchanged — only their
 * transport moved (they are now http-api deps / route targets).
 * This helper slices the three contiguous main.js blocks that
 * hold them and evaluates the REAL functions under the suite's
 * stubs, so the locks keep executing the shipped code:
 *
 *   dashboard block — let currentMozillaListen … end of
 *     mozillaDashboardStream: mozillaApiBase, mozillaDashboardPort,
 *     mozillaDataDir, mozillaLocalToken, httpLocalValidate,
 *     httpLocalTimeoutMs, httpLocalFetchInit, mozillaDashboard,
 *     mozillaDashboardStream.
 *   prepare block — function mozillaPortOf … end of
 *     mozillaClearSignInStorage: mozillaPortOf, mozillaWithPort,
 *     mozillaPortIsFree, mozillaChooseListen, mozillaRecordedListen,
 *     mozillaProbeListen, prepareMozillaData,
 *     mozillaAdoptRecordedListen, mozillaClearSignInStorage.
 *   lantern block — function prepareLanternData (BUILD 2059
 *     Phase 2, T4 fix): the pure %ProgramData%\Lantern path
 *     computation sits between the prepare block's end marker
 *     ('/* Lantern data-dir path', its own header comment) and
 *     the view block, so it belongs to NO slice above — the
 *     route reported it unwired until this slice was added.
 *     BUILD 2059 Phase 3: lanternLogs() (GET /api/lantern/logs
 *     tail) sits directly after prepareLanternData in the same
 *     slice and is returned alongside it.
 *   view block — let mozillaSignInWin … end of
 *     startMozillaSignInView: recordMozillaSignInResult,
 *     waitMozillaSignInResult, closeMozillaSignInView,
 *     closeMozillaSignInViewById, startMozillaSignInView.
 *
 * loadMainBlocks(mainSrc, stubs) — stubs: { app, BrowserWindow,
 * session, hostLog, fetch, net, fs, path, isMozillaSignInUrl,
 * mozillaSignInSuccessResult, emitSvcEvent, win }. `fetch` is
 * passed as a parameter (never the global): the suite's fake
 * core fetch answers the dashboard/probe calls, while the stub
 * host's fetch wrapper (if one is running) only rewrites
 * relative '/api/...' URLs. Returns the functions above, plus
 * mozillaCurrentBase (= mozillaApiBase, the verb main passes to
 * the HTTP API as its current-base dep).
 *
 * The transport itself is locked separately, by source: the
 * http-api route table must list the dashboard / prepare-data /
 * signin-view routes and main.js must pass these same functions
 * as createHttpApi deps (asserted in the calling suite). */
const path = require('path');

function sliceOf(hay, from, to) {
  const a = hay.indexOf(from);
  if (a < 0) return '';
  const b = to ? hay.indexOf(to, a + from.length) : hay.length;
  return hay.slice(a, b < 0 ? hay.length : b);
}

function loadMainBlocks(mainSrc, stubs) {
  const s = stubs || {};
  const dashboard = sliceOf(mainSrc, 'let currentMozillaListen', '/* Speed test through a live SOCKS port');
  const prepare = sliceOf(mainSrc, 'function mozillaPortOf', '/* Lantern data-dir path');
  const lantern = sliceOf(mainSrc, 'function prepareLanternData()', '/* BUILD 2048E');
  const view = sliceOf(mainSrc, 'let mozillaSignInWin = null;', 'async function shellOpen(url)');
  if (!dashboard || dashboard.length < 200) throw new Error('main-blocks: dashboard block marker moved in main.js');
  if (!prepare || prepare.length < 200) throw new Error('main-blocks: prepare block marker moved in main.js');
  if (!lantern || lantern.length < 100) throw new Error('main-blocks: lantern block marker moved in main.js');
  if (!view || view.length < 200) throw new Error('main-blocks: sign-in view block marker moved in main.js');
  const code = dashboard + '\n' + prepare + '\n' + lantern + '\n' + view +
    '\nreturn { mozillaDashboard, mozillaDashboardStream, httpLocalValidate, httpLocalTimeoutMs, ' +
    'httpLocalFetchInit, mozillaApiBase, mozillaDashboardPort, mozillaPortOf, mozillaWithPort, ' +
    'mozillaPortIsFree, mozillaChooseListen, mozillaRecordedListen, mozillaProbeListen, ' +
    'prepareMozillaData, mozillaAdoptRecordedListen, mozillaClearSignInStorage, prepareLanternData, lanternLogs, ' +
    'startMozillaSignInView, closeMozillaSignInViewById, closeMozillaSignInView, ' +
    'waitMozillaSignInResult, recordMozillaSignInResult, mozillaCurrentBase: mozillaApiBase, ' +
    'mozillaSignInViewId: () => mozillaSignInViewId };';
  /* BUILD 2059 Phase 5 (icon): the sign-in view slice now
   * references main.js's own __dirname (the shield .ico path);
   * a `new Function` body has no module scope, so pass the real
   * electron dir as a parameter of the same name — the same
   * pattern loadMainHandlers already uses for appRoot. */
  const fn = new Function('__dirname', 'app', 'BrowserWindow', 'session', 'hostLog', 'fetch', 'net', 'fs', 'path',
    'isMozillaSignInUrl', 'mozillaSignInSuccessResult', 'emitSvcEvent', 'win', code);
  return fn(path.dirname(require.resolve('../main.js')), s.app, s.BrowserWindow, s.session, s.hostLog, s.fetch, s.net, s.fs, s.path,
    s.isMozillaSignInUrl, s.mozillaSignInSuccessResult, s.emitSvcEvent, s.win == null ? null : s.win);
}

module.exports = { loadMainBlocks, loadMainHandlers, sliceOf };

/* loadMainHandlers(mainSrc, stubs) — the BUILD 2059 Phase 2
 * contract suite's companion to loadMainBlocks: the remaining
 * plain-Node inline handlers of main.js (the ones the HTTP API
 * server takes as deps), sliced from the REAL file and evaluated
 * together so cross-references resolve (loadState is used by
 * storeSet, applyShortcut by applySettingsSideEffects, ...).
 * Blocks, in main.js order:
 *   appRoot    — appRoot, ENGINE_FOLDERS, engineDir, coreDir
 *   store      — DEFAULT_STATE, loadState, saveState, readSecrets,
 *                secretGet, secretSet, secretDelete
 *   updater    — parseSemver, parseCurrentVersion, isNewerVersion,
 *                windowsAssetVersion, checkUpdates,
 *                applySettingsSideEffects
 *   netprobe   — tcpPingProbe, fetchTextNet
 *   speedtest  — speedTestNet (Electron `session` — stubbed; only
 *                its validation refusals run off Electron)
 *   dnsprobe   — dnsProbeNet
 *   save       — saveTextFile, saveDailyReport
 *   shortcut   — applyShortcut, applyShortcutRoute
 *   storeops   — storeGet, storeSet, secretHas
 *   window     — windowMinimize, windowMaximizeToggle, windowClose,
 *                windowIsMaximized
 *   backup     — backupExport, backupImport
 *   writecfg   — writeEngineConfig
 *   shell      — shellOpen, appMeta, setProtection
 * stubs: { app, dialog, safeStorage, session, shell,
 * globalShortcut, fetch, net, fs, path, https, emitSvcEvent,
 * refreshTray, win, SHOOT, mozillaDashboardPort }.
 * `dialog`, `shell`, `safeStorage`, `session`, `globalShortcut`
 * and `BrowserWindow` (via loadMainBlocks) are the Windows-only
 * primitives: the suite passes recording stand-ins for them and
 * the real-primitive legs are CI-only (Windows + Electron).
 * `SHOOT` is a parameter, not the module const: evaluating twice
 * (false / true) is how the shoot-mode store guard is tested.
 * `win` is a parameter: the suite passes a recording fake window
 * for the route legs; the real BrowserWindow legs are CI-only. */
function loadMainHandlers(mainSrc, stubs) {
  const s = stubs || {};
  const blocks = [
    sliceOf(mainSrc, 'function appRoot()', '/* User data location'),
    sliceOf(mainSrc, 'const DEFAULT_STATE = {', 'function parseSemver'),
    sliceOf(mainSrc, 'function parseSemver', '/* ---------- window / tray ---------- */'),
    sliceOf(mainSrc, 'function tcpPingProbe(opts)', '/* ---------- UI-S-B2 loopback + diagnostics ---------- */'),
    sliceOf(mainSrc, 'async function speedTestNet(opts)', '/* Through-proxy DNS probe'),
    sliceOf(mainSrc, 'function dnsProbeNet(opts)', '/* Problem-report files'),
    sliceOf(mainSrc, 'async function saveTextFile(opts)', '/* Global shortcut'),
    sliceOf(mainSrc, 'let shortcutRegistered = false;', 'function storeGet(key)'),
    sliceOf(mainSrc, 'function storeGet(key)', '/* ---------- window controls'),
    sliceOf(mainSrc, 'function windowMinimize()', '/* ---------- backup / restore'),
    sliceOf(mainSrc, 'async function backupExport()', '/* Engine config delivery'),
    sliceOf(mainSrc, 'function writeEngineConfig(opts)', '/* Mozilla dashboard port helpers'),
    sliceOf(mainSrc, 'async function shellOpen(url)', '/* ---------- lifecycle ---------- */'),
  ];
  for (let i = 0; i < blocks.length; i++) {
    if (!blocks[i] || blocks[i].length < 100) {
      throw new Error('main-blocks: handler block ' + i + ' marker moved in main.js');
    }
  }
  const code = "let protectionWord = 'Not protected';\n" + blocks.join('\n') +
    '\nreturn { appRoot, engineDir, coreDir, loadState, saveState, readSecrets, ' +
    'secretGet, secretSet, secretDelete, secretHas, storeGet, storeSet, ' +
    'parseSemver, parseCurrentVersion, isNewerVersion, windowsAssetVersion, ' +
    'checkUpdates, applySettingsSideEffects, applyShortcut, applyShortcutRoute, ' +
    'tcpPingProbe, fetchTextNet, speedTestNet, dnsProbeNet, ' +
    'saveTextFile, saveDailyReport, backupExport, backupImport, writeEngineConfig, ' +
    'windowMinimize, windowMaximizeToggle, windowClose, windowIsMaximized, ' +
    'shellOpen, appMeta, setProtection };';
  /* appRoot reads main.js's own __dirname (path.join(__dirname,
   * '..') in dev); a `new Function` body has no module scope, so
   * pass the real electron dir as a parameter of the same name. */
  const fn = new Function('__dirname', 'app', 'dialog', 'safeStorage', 'session', 'shell', 'globalShortcut',
    'fetch', 'net', 'fs', 'path', 'https', 'emitSvcEvent', 'refreshTray', 'win', 'SHOOT',
    'mozillaDashboardPort', code);
  return fn(path.dirname(require.resolve('../main.js')), s.app, s.dialog, s.safeStorage, s.session, s.shell, s.globalShortcut,
    s.fetch, s.net, s.fs, s.path, s.https, s.emitSvcEvent, s.refreshTray,
    s.win == null ? null : s.win, !!s.SHOOT, s.mozillaDashboardPort);
}
