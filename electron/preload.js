'use strict';
/* Minimal typed bridge — the renderer never touches Node or the pipe directly. */
const { contextBridge, ipcRenderer, webUtils } = require('electron');

/* BUILD 2055 (WS1): per-request ids for the streaming bridge —
 * lines arrive on one shared channel and are filtered by id. */
let httpLocalStreamSeq = 0;

contextBridge.exposeInMainWorld('ember', {
  call: (method, params) => ipcRenderer.invoke('svc:call', method, params),
  tcpPing: (host, port, timeoutMs) => ipcRenderer.invoke('net:tcpPing', { host, port, timeoutMs }),
  fetchText: (url, headers) => ipcRenderer.invoke('net:fetchText', { url, headers }),
  /* UI-S-B2 bridges (main.js net:* / ember:* handlers). */
  httpLocal: (method, path, body, timeoutMs) => ipcRenderer.invoke('net:httpLocal', { method, path, body, timeoutMs }),
  /* BUILD 2055 (WS1): the streaming sibling (main.js
   * net:httpLocalStream) — onLine(line) fires per NDJSON line
   * as it lands; the returned promise resolves with the
   * handler's result ({status:200, streamed:true} at body
   * end, or the whole {status, json, text} on non-200). The
   * line listener is ALWAYS removed when the invoke settles. */
  httpLocalStream: (method, path, body, timeoutMs, onLine) => {
    const id = 'hls-' + Date.now().toString(36) + '-' + (++httpLocalStreamSeq);
    const listener = (_e, msg) => {
      if (!msg || msg.id !== id) return;
      if (typeof onLine === 'function') { try { onLine(msg.line); } catch { /* a bad line consumer must not break the stream */ } }
    };
    ipcRenderer.on('net:httpLocalStream:line', listener);
    return ipcRenderer.invoke('net:httpLocalStream', { method, path, body, timeoutMs, id })
      .finally(() => { ipcRenderer.removeListener('net:httpLocalStream:line', listener); });
  },
  speedTest: (opts) => ipcRenderer.invoke('net:speedTest', opts),
  dnsProbe: (opts) => ipcRenderer.invoke('net:dnsProbe', opts),
  saveTextFile: (suggestedName, text) => ipcRenderer.invoke('ember:saveTextFile', { suggestedName, text }),
  saveDailyReport: (date, text) => ipcRenderer.invoke('ember:saveDailyReport', { date, text }),
  applyShortcut: (on) => ipcRenderer.invoke('ember:applyShortcut', { on }),
  onShortcutToggle: (cb) => { ipcRenderer.on('app:shortcutToggle', () => cb()); },
  /* Electron 45 removed File.path; webUtils is the supported way to
   * learn an imported file's on-disk path (OpenVPN needs configPath). */
  getPathForFile: (file) => { try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } },
  onEvent: (cb) => { ipcRenderer.on('svc:event', (_e, ev) => cb(ev)); },
  store: {
    get: (key) => ipcRenderer.invoke('store:get', key),
    set: (key, value) => ipcRenderer.invoke('store:set', key, value),
  },
  secrets: {
    get: (key) => ipcRenderer.invoke('secret:get', key),
    set: (key, value) => ipcRenderer.invoke('secret:set', key, value),
    has: (key) => ipcRenderer.invoke('secret:has', key),
    delete: (key) => ipcRenderer.invoke('secret:delete', key),
  },
  updater: { check: () => ipcRenderer.invoke('updater:check') },
  openExternal: (url) => ipcRenderer.invoke('shell:open', url),
  meta: () => ipcRenderer.invoke('app:meta'),
  setProtection: (word) => ipcRenderer.send('app:protection', word),
  /* Window controls (frameless window, main.js win:* handlers). */
  minimize: () => ipcRenderer.invoke('win:minimize'),
  maximizeToggle: () => ipcRenderer.invoke('win:maximizeToggle'),
  closeWindow: () => ipcRenderer.invoke('win:close'),
  isMaximized: () => ipcRenderer.invoke('win:isMaximized'),
  onMaximizedChange: (cb) => { ipcRenderer.on('win:maximized', (_e, maximized) => cb(maximized)); },
  /* Backup / restore + RegionHop defaults (main.js ember:* handlers). */
  backupExport: () => ipcRenderer.invoke('ember:backupExport'),
  backupImport: () => ipcRenderer.invoke('ember:backupImport'),
  regionhopDefaults: () => ipcRenderer.invoke('ember:regionhopDefaults'),
  /* Engine config delivery (repair 2042, SINGBOX): writes a generated
   * engine config under userData/engine-configs/ and resolves to its
   * absolute path (sing-box takes its config from a file). */
  writeEngineConfig: (name, text) => ipcRenderer.invoke('ember:writeEngineConfig', { name, text }),
  /* BUILD 2044: Mozilla data-dir preparation (ember:prepareMozillaData)
   * and Psiphon config/server-list staging (ember:stagePsiphon). */
  prepareMozillaData: () => ipcRenderer.invoke('ember:prepareMozillaData'),
  /* BUILD 2048: read-only probe of the listen recorded in the core's
   * config.json (ember:mozillaRecordedListen) — adoption after an app
   * restart must find a still-running core on a previously moved port
   * without re-running prepare (which would move the port again).
   * BUILD 2048 G5 (N2): the read is PURE (no side effect in main);
   * adoption goes through mozillaAdoptRecordedListen, which probes
   * in main and re-aims main's base only on success. */
  mozillaRecordedListen: () => ipcRenderer.invoke('ember:mozillaRecordedListen'),
  mozillaAdoptRecordedListen: () => ipcRenderer.invoke('ember:mozillaAdoptRecordedListen'),
  /* BUILD 2048 G5 (M3): main's ACTUAL current dashboard base —
   * the sign-in flow pins against this, not a renderer variable. */
  mozillaCurrentBase: () => ipcRenderer.invoke('ember:mozillaCurrentBase'),
  /* BUILD 2048E: the app-controlled Mozilla sign-in view
   * (ember:mozillaSignInView) — resolves {code, state, error}
   * intercepted on Mozilla's OAuth success page, null when the
   * user closed the view first, or {superseded:true} when a
   * newer invoke replaced it (G5, N1). */
  mozillaSignInView: (url) => ipcRenderer.invoke('ember:mozillaSignInView', url),
  /* BUILD 2048 G5 (N1): the flow's close verb for the sign-in
   * view — every flow settle path calls it so the view never
   * outlives its flow. BUILD 2048 (A-6): the close names the
   * flow's view id; main no-ops a close whose id is not the
   * current window's. mozillaSignInViewId reads the current
   * window's id (the flow stores its own right after invoke). */
  mozillaSignInViewClose: (viewId) => ipcRenderer.invoke('ember:mozillaSignInViewClose', viewId),
  mozillaSignInViewId: () => ipcRenderer.invoke('ember:mozillaSignInViewId'),
  /* BUILD 2048 G5 (L5): Mozilla sign-out clears the sign-in
   * partition's storage in main (ember:mozillaClearSignInStorage). */
  mozillaClearSignInStorage: () => ipcRenderer.invoke('ember:mozillaClearSignInStorage'),
  /* BUILD 2047 (item 7): Lantern data dir (%ProgramData%\Lantern). */
  prepareLanternData: () => ipcRenderer.invoke('ember:prepareLanternData'),
  stagePsiphon: (configText) => ipcRenderer.invoke('ember:stagePsiphon', { configText }),
  /* FIX ROUND 1 (M1b): Aether identity-file existence check
   * (ember:aetherIdentityExists) — gates trust in the
   * aetherRegistered store flag. */
  aetherIdentityExists: () => ipcRenderer.invoke('ember:aetherIdentityExists'),
  /* BUILD 2049 (Item 3): the Aether data probe's transfer bridge
   * (net:aetherProbe — status/method/body/response-text through
   * a throwaway SOCKS-pinned session, confined to the probe's
   * endpoint families), the MASQUE identity CONTENTS reader
   * (ember:aetherReadIdentity — strict validation, D4), and the
   * per-network facts (ember:aetherNetworkInfo — hashed network
   * key + IPv6-route verdict for the ladder memories, D1/D5). */
  aetherProbe: (opts) => ipcRenderer.invoke('net:aetherProbe', opts),
  aetherReadIdentity: () => ipcRenderer.invoke('ember:aetherReadIdentity'),
  aetherNetworkInfo: () => ipcRenderer.invoke('ember:aetherNetworkInfo'),
});
