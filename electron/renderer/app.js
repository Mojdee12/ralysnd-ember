'use strict';
/* Ralysnd Ember — renderer SPA. Screens are the owner's approved HTML renders
 * (templates.json, extracted mechanically from windows-parity/renders);
 * this file wires them: hash routing, the rail, live engine state words,
 * real toggles (persisted under the canonical camelCase settings keys of
 * main.js DEFAULT_STATE — slug keys are abolished), connect bars, the
 * tri-state service bar, profile import + the Servers page, URnetwork
 * accounts and the guarded updater.
 *
 * Repair 2042: every visible control is either wired to a real action,
 * or disabled with a stated reason (.dis + title). No dead controls. */
const { controllers: CTRLS, engineState, wireServiceEvents, isConnectedWord, reconcile } = window.EmberControllers;
const LOGS = window.EmberControllers.logs;
const BYEDPI = window.EmberControllers.byedpi;
const REGIONHOP = window.EmberControllers.regionhop;
const ZAPRET_STRATEGIES = window.EmberControllers.ZAPRET_STRATEGIES || [];
const EP = window.EmberProfiles;
const ENGINES = ['v2ray', 'mozilla', 'lantern', 'wireguard', 'warp', 'psiphon', 'openvpn', 'emberwarp', 'masque', 'urnetwork'];
const ENGINE_LABEL = { v2ray: 'V2Ray', mozilla: 'Mozilla', lantern: 'Lantern', wireguard: 'WireGuard', warp: 'WARP', psiphon: 'Psiphon', openvpn: 'OpenVPN', emberwarp: 'EmberWarp', masque: 'MASQUE', urnetwork: 'URnetwork' };
/* BUILD 2052 (W1b): the aether endpoint-scan modes, mirroring
   controllers.js AETHER_SCAN_MODES / src2's persisted set. */
const AETHER_SCAN_MODES = ['turbo', 'balanced', 'thorough', 'stealth', 'ironclad'];
let templates = {}, store = {}, meta = {}, currentScreen = 'home';
let serversFilter = 'all', serversQuery = '';

const DEMO_PROFILES = [
  { id: 'demo-1', name: 'Frankfurt — VLESS', protocol: 'vless', address: 'de.example.net', port: 443, security: 'tls', engine: 'v2ray', group: 'My servers', ping: 84 },
  { id: 'demo-2', name: 'Netherlands — Trojan', protocol: 'trojan', address: 'nl.example.net', port: 443, security: 'tls', engine: 'v2ray', group: 'My servers', ping: 96 },
  { id: 'demo-3', name: 'Plain HTTP proxy', protocol: 'http', address: 'proxy.example.net', port: 8080, security: 'none', engine: 'v2ray', group: 'My servers', ping: 121 },
];

/* Canonical settings (main.js DEFAULT_STATE.settings, camelCase).
 * SETTING_DEFAULTS mirrors main's defaults for keys an older state
 * file may lack; sniffing/fakeDns/routingPreset/domainStrategy are
 * renderer-consumed keys (the Xray config builder reads them) with
 * v2rayNG-matching defaults. */
const SETTING_DEFAULTS = {
  smartRouting: false, killSwitch: false, autoConnect: false,
  byedpiHop: false, dailyProblemReport: false, appLock: false,
  // BUILD 2048 (scan F-17/F-15e): dead keys sessionBudget /
  // batteryReport / leakTestOnConnect (zero readers — the live
  // budget is sessionBudgetMb below) and the write-only
  // system-proxy key (no consumer ever existed) removed, mirroring
  // main.js DEFAULT_STATE.
  tunMode: true, emberwarpEngine: 'aether',
  mozillaBootstrap: 'off', // BUILD 2049 (Item 1): mirrors main.js DEFAULT_STATE.settings — the Mozilla bootstrap donor choice
  remoteDns: 'https://dns.google/dns-query', localDns: '8.8.8.8', socksPort: 10808,
  startOnBoot: false, closeToTray: false,
  sniffing: true, fakeDns: false, routingPreset: 'global', domainStrategy: 'IPIfNonMatch',
  // 2042 Phase 3 (UI-S-A keys; consumers in profiles.js / controllers.js).
  autoConnect: false,
  dnsPreset: 'google', dnsTransport: 'doh', localDns: '8.8.8.8',
  listenAddress: '127.0.0.1', lanSharing: false, lanAuthUser: '',
  regionHopEnabled: false, dpiLabEnabled: false,
  // UI-S-B2 keys (mirror main.js DEFAULT_STATE.settings).
  trafficAccounting: true, sessionBudgetMb: 0,
  sweepAutoCut: false, sweepThreshold: 3,
  subscriptionAutoUpdate: false, subRefreshHours: 24, hwid: '',
  globalShortcut: false,
  // FIX-ROUND2: the owner's standing exception (Android 2151) —
  // the connected-but-blocked alert ships DEFAULT ON, unlike
  // every other Ember-added feature. Consumer: blockedWatcher
  // in this file. (main.js DEFAULT_STATE.settings needs the same
  // key for the persisted default — coordinator wiring item.)
  connectedButBlocked: true,
};
function settingGet(key) {
  const s = store.settings || {};
  return s[key] !== undefined ? s[key] : SETTING_DEFAULTS[key];
}
async function persistSetting(key, value) {
  store.settings = store.settings || {};
  store.settings[key] = value;
  window.__emberSettings = store.settings;
  await window.ember.store.set('settings', store.settings);
}
async function persistProfiles() { await window.ember.store.set('profiles', store.profiles || []); }

/* ---------- BUILD 2055 (WS3, P-1): the kill-switch driver ----------
 * settings.killSwitch (default OFF — the owner's default-OFF law)
 * guards a live tunnel session with persistent service-side rules:
 * while armed, traffic may leave only through the tunnel interface
 * (plus the engine/service executables, so the tunnel can
 * re-establish, and loopback). The renderer drives the service
 * through the fixed host contract — svc('killswitch.arm',
 * {engine}) / svc('killswitch.disarm', {}) / svc('killswitch.state',
 * {}) → {armed, interfaceIndex} — and follows USER INTENT exactly
 * (the Android CoreService semantics: protection holds on
 * UNEXPECTED death; only user intent releases it):
 *   - a covered engine stamps Connected → arm (the engineState
 *     listener registered in boot, next to the adoption listener);
 *   - a user-initiated disconnect of the LAST covered session
 *     (toggleConnect's disconnect paths call
 *     killSwitchUserDisconnected) → disarm;
 *   - an unexpected engine/proc death (wireServiceEvents'
 *     proc.exit handling in controllers.js) → NO disarm. That is
 *     the point of the feature;
 *   - the Settings toggle flipped ON while a covered session is
 *     Connected → arm for that session; flipped OFF → disarm
 *     (killSwitchOnToggleFlip, called from wireToggles right after
 *     the standard persistSetting);
 *   - at shell start, a stale armed state with no live covered
 *     session is released (killSwitchReconcileOnBoot) — a previous
 *     life may have died holding it.
 * Coverage is EXACTLY the engines the host can resolve a tunnel
 * adapter index for. KILLSWITCH_ENGINES must match the host
 * resolver's coverage; an engine outside it is never armed, its
 * disconnect never disarms, and the Settings copy (KILLSWITCH_COPY)
 * says so plainly. */
const KILLSWITCH_ENGINES = ['v2ray', 'mozilla', 'openvpn'];
const KILLSWITCH_COPY = 'Block traffic if the tunnel drops — guards V2Ray, Mozilla and OpenVPN sessions only; other engines are not covered.';
function killSwitchCovered(engine) { return KILLSWITCH_ENGINES.includes(engine); }
function killSwitchAnyCoveredLive() {
  return KILLSWITCH_ENGINES.some(e => isConnectedWord(engineState.get(e)));
}
/* BUILD 2055 (W7): EVERY kill-switch service call from this
 * driver (arm, disarm, state) goes through ONE serialized
 * promise chain, so calls land at the service in the order the
 * driver issued them — a fast disarm can never overtake a slow
 * in-flight arm from the toggle-flip path and leave the service
 * armed after the user's release already "ran". Each caller
 * gets its OWN promise (its own result / rejection, so every
 * existing error surface is unchanged); a failed call settles
 * the chain link but never breaks the chain for later calls. */
let killSwitchChain = Promise.resolve();
function killSwitchCall(method, params) {
  const run = killSwitchChain.then(() => window.ember.call(method, params));
  killSwitchChain = run.then(() => {}, () => {});
  return run;
}
async function killSwitchArm(engine) {
  if (!killSwitchCovered(engine)) return;
  if (settingGet('killSwitch') !== true) return;
  try {
    await killSwitchCall('killswitch.arm', { engine });
    shellLog('shell killswitch armed engine=' + engine);
  } catch (e) {
    /* Never silent, never claim protection: the failure is named
     * on the face's own error surface (Mozilla's page error line
     * via paintMozillaError, plus the sticky bar every face's
     * failures use — the mozillaAction shape). The session itself
     * is NOT torn down. */
    const err = new Error('Kill switch could not be armed for ' + (ENGINE_LABEL[engine] || engine) +
      ' — this session is NOT protected by the kill switch: ' + (e && e.message ? e.message : String(e)));
    if (engine === 'mozilla') paintMozillaError(err);
    showSvcError(err);
    shellLog('shell killswitch ARM FAILED engine=' + engine + ' error=' + (e && e.message ? e.message : String(e)));
  }
}
async function killSwitchDisarm(reason) {
  try {
    await killSwitchCall('killswitch.disarm', {});
    shellLog('shell killswitch disarmed (' + reason + ')');
  } catch (e) {
    showSvcError(new Error('Kill switch could not be disarmed (' + reason + ') — protection may still be holding: ' +
      (e && e.message ? e.message : String(e))));
    shellLog('shell killswitch DISARM FAILED (' + reason + ') error=' + (e && e.message ? e.message : String(e)));
  }
}
/* User intent: toggleConnect's disconnect paths call this AFTER
 * the engine's own stop has settled. An uncovered engine's
 * disconnect never disarms; a covered disconnect disarms only
 * when no other covered session is still Connected. */
async function killSwitchUserDisconnected(engine) {
  if (!killSwitchCovered(engine)) return;
  /* Nothing was armed while the setting is OFF (killSwitchArm
   * gates on it), so there is nothing to release — and a
   * needless disarm could paint a false "protection may still
   * be holding" error on a switch that was never on. */
  if (settingGet('killSwitch') !== true) return;
  if (killSwitchAnyCoveredLive()) return;
  await killSwitchDisarm('user disconnect of ' + engine);
}
/* The Settings toggle flipped: ON arms for any live covered
 * session; OFF releases the switch outright (user intent). */
async function killSwitchOnToggleFlip(on) {
  if (!on) { await killSwitchDisarm('kill switch turned off in Settings'); return; }
  for (const e of KILLSWITCH_ENGINES) {
    if (isConnectedWord(engineState.get(e))) await killSwitchArm(e);
  }
}
/* Startup reconcile: no session is expected at a fresh start, so
 * an armed state found here is stale (a previous life died
 * holding it) and is released, with the release logged. A state
 * error is logged and never blocks startup. */
async function killSwitchReconcileOnBoot() {
  let st = null;
  try { st = await killSwitchCall('killswitch.state', {}); }
  catch (e) {
    shellLog('shell killswitch reconcile: state check failed: ' + (e && e.message ? e.message : String(e)));
    return;
  }
  if (st && st.armed && !killSwitchAnyCoveredLive()) {
    try {
      await killSwitchCall('killswitch.disarm', {});
      shellLog('shell killswitch reconcile: released a stale kill switch left armed by a previous session — no live V2Ray/Mozilla session at start');
    } catch (e) {
      shellLog('shell killswitch reconcile: stale release failed: ' + (e && e.message ? e.message : String(e)));
    }
  }
}

function route() {
  const h = (location.hash || '#/home').replace('#/', '');
  return ['home', 'home-connected', ...ENGINES, 'servers', 'settings', 'account', 'logs'].includes(h) ? h : 'home';
}
function engineOf(screen) {
  if (ENGINES.includes(screen)) return screen;
  if (screen === 'home' || screen === 'home-connected') return (store.selectedEngine || 'mozilla');
  return null;
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
/* BUILD 2047 (item 2): the in-flight state words — while an
 * engine carries one of these, the connect has NOT resolved and
 * the UI must say so unmistakably (pulsing bar button + explicit
 * "Connecting… <Engine>" status line, painted by
 * paintConnectStatus / refreshConnectBar). */
const IN_FLIGHT_WORDS = ['starting', 'connecting', 'registering', 'reconnecting', 'stopping'];
function isInFlightWord(word) {
  return IN_FLIGHT_WORDS.includes(String(word || '').trim().toLowerCase());
}
/* BUILD 2047 (item 3): scroll + focus preservation across the
 * full-page render() path. render() replaces #app's innerHTML,
 * which used to throw Settings (and every other .content page)
 * back to scrollTop 0 on every tap that re-rendered. The state
 * is captured before the swap and restored after wiring, but
 * ONLY for a re-render of the same screen — a navigation to a
 * different screen still starts at the top, as it should. */
function captureScrollState() {
  const c = document.querySelector('#app .content');
  return {
    screen: currentScreen,
    top: c ? c.scrollTop : 0,
    activeId: (document.activeElement && document.activeElement.id) || null,
  };
}
function restoreScrollState(saved) {
  if (!saved || saved.screen !== currentScreen || !saved.top) return false;
  const c = document.querySelector('#app .content');
  if (!c) return false;
  c.scrollTop = saved.top;
  return true;
}
function disableWithReason(el, reason) {
  if (!el) return;
  el.classList.add('dis'); el.title = reason; el.style.cursor = 'not-allowed';
  el.onclick = null;
}

/* ---------- profiles ---------- */
function selectedProfile() {
  return (store.profiles || []).find(p => p.id === store.selectedProfileId) || null;
}
function selectedProfileFor(engine) {
  const want = engine === 'urnetwork' ? 'v2ray' : engine;
  const sel = selectedProfile();
  if (sel && sel.engine === want) return sel;
  return (store.profiles || []).find(p => p.engine === want) || null;
}
async function addProfiles(list) {
  store.profiles = [...(store.profiles || []), ...list];
  if (!store.selectedProfileId && list.length) {
    store.selectedProfileId = list[0].id;
    await window.ember.store.set('selectedProfileId', store.selectedProfileId);
  }
  await persistProfiles();
  if (currentScreen === 'servers') renderServersPage();
}

/* ---------- import (B-3) ---------- */
async function importLinksText(text) {
  const lines = String(text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const added = [], errs = [];
  for (const line of lines) {
    try { added.push(EP.parseLink(line)); } catch (e) { errs.push(e.message); }
  }
  if (!added.length) throw new Error(errs[0] || 'Nothing importable in that text.');
  await addProfiles(added);
  return added.length + ' config(s) imported' + (errs.length ? ' — ' + errs.length + ' line(s) skipped: ' + errs[0] : '');
}
/* Subscriptions (UI-S-B2 task 5): entries are
 * {id, name, url, updatedAt, hwid, autoUpdate, lastFetchedAt} —
 * the B2 fields are additive; older entries are extended in place
 * by normalizeSubscription. HWID mirrors Android exactly
 * (src2 sub_fetcher.dart): a non-empty hwid is sent as the
 * `x-hwid` request header — nothing else, no User-Agent games.
 * A subscription's own hwid wins; new subscriptions inherit the
 * global settings.hwid as their default. */
function normalizeSubscription(s) {
  if (!s || typeof s !== 'object') return s;
  if (s.hwid === undefined) s.hwid = '';
  if (s.autoUpdate === undefined) s.autoUpdate = false;
  if (s.lastFetchedAt === undefined) s.lastFetchedAt = s.updatedAt || 0;
  return s;
}
async function fetchSubscriptionBody(url, hwid) {
  // Prefer the main-process fetch (no CORS limit on subscription hosts);
  // fall back to renderer fetch if the bridge is unavailable.
  if (window.ember.fetchText) {
    const headers = hwid ? { 'x-hwid': hwid } : undefined;
    const r = await window.ember.fetchText(url, headers);
    if (!r.ok) throw new Error('Subscription fetch failed: ' + r.error);
    return r.text;
  }
  const res = await fetch(url, { headers: hwid ? { 'x-hwid': hwid } : {} });
  if (!res.ok) throw new Error('Subscription fetch failed: HTTP ' + res.status);
  return res.text();
}
async function importSubscription(url, existing) {
  const sub = existing ? normalizeSubscription(existing)
    : { id: 'sub-' + Date.now(), name: url, url, updatedAt: 0,
        hwid: settingGet('hwid') || '', autoUpdate: false, lastFetchedAt: 0 };
  const body = await fetchSubscriptionBody(url, sub.hwid || '');
  const { profiles, errors } = EP.parseSubscriptionBody(body);
  if (!profiles.length) throw new Error('No usable configs in that subscription' + (errors.length ? ' (' + errors.length + ' unparseable lines)' : ''));
  if (existing) {
    // Refetch replaces the subscription's previous group members.
    store.profiles = (store.profiles || []).filter(p => p.group !== url);
  }
  profiles.forEach(p => { p.group = url; });
  await addProfiles(profiles);
  sub.updatedAt = Date.now(); sub.lastFetchedAt = Date.now();
  if (!existing) store.subscriptions = [...(store.subscriptions || []), sub];
  await window.ember.store.set('subscriptions', store.subscriptions);
  return profiles.length + ' config(s) imported from the subscription';
}
/* Boot refresh (task 5): when subscriptionAutoUpdate is on,
 * refetch every subscription whose lastFetchedAt is older than
 * subRefreshHours. Boot-check only — no timers. Failures are
 * noted, never fatal to boot. */
async function refreshSubscriptionsOnBoot() {
  if (settingGet('subscriptionAutoUpdate') !== true) return;
  const intervalMs = Math.max(1, Number(settingGet('subRefreshHours') || 24)) * 3600 * 1000;
  const now = Date.now();
  for (const s of (store.subscriptions || []).map(normalizeSubscription)) {
    if (now - (s.lastFetchedAt || 0) < intervalMs) continue;
    try { await importSubscription(s.url, s); }
    catch (e) { showSvcNote('Subscription refresh failed for ' + s.name + ': ' + (e.message || e)); }
  }
}
async function handleImportFiles(files) {
  const added = [], errs = [];
  for (const file of files) {
    try {
      const text = await file.text();
      if (/\.conf$/i.test(file.name)) added.push(EP.parseWireGuardConf(text, file.name));
      else if (/\.ovpn$/i.test(file.name)) {
        const p = EP.parseOvpn(text, file.name);
        // ovpn.start needs an on-disk configPath; the preload's
        // webUtils bridge supplies it (Electron 45 removed File.path).
        // BUILD 2047 (item 5): a missing path is no longer an
        // import defect — the profile keeps its configText and
        // OpenVpnEngine materialises it to a file on connect.
        p.configPath = (window.ember.getPathForFile && window.ember.getPathForFile(file)) || file.path || '';
        added.push(p);
      } else errs.push(file.name + ': only .conf and .ovpn files are supported');
    } catch (e) { errs.push(file.name + ': ' + e.message); }
  }
  if (added.length) await addProfiles(added);
  if (errs.length) showSvcError(new Error(errs.join(' · ')));
  else if (added.length) showSvcNote(added.length + ' profile(s) imported.');
  if (currentScreen === 'servers') renderServersPage();
}
/* QR image import (2042): decode a QR code from a picked image in
 * the renderer (window.EmberQr, renderer/qr.js + jsQR) and feed the
 * payload — a proxy link, or several one per line — to the same
 * importLinksText flow as Paste link. */
function pickQrImageFile() {
  let inp = document.getElementById('ember-qr-import');
  if (!inp) {
    inp = document.createElement('input');
    inp.type = 'file'; inp.id = 'ember-qr-import'; inp.accept = 'image/*';
    inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.onchange = async () => {
      const file = inp.files && inp.files[0];
      inp.value = '';
      if (!file) return;
      try {
        if (!window.EmberQr) throw new Error('QR import is unavailable in this build.');
        const payload = await window.EmberQr.decodeFromFile(file);
        if (!payload) { await emberConfirm('No QR code found in that image.'); return; }
        showSvcNote(await importLinksText(payload));
      } catch (e) { showSvcError(e); }
    };
  }
  inp.click();
}
function pickImportFile() {
  let inp = document.getElementById('ember-file-import');
  if (!inp) {
    inp = document.createElement('input');
    inp.type = 'file'; inp.id = 'ember-file-import'; inp.accept = '.conf,.ovpn';
    inp.multiple = true; inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.onchange = () => { handleImportFiles([...inp.files]).catch(e => showSvcError(e)); inp.value = ''; };
  }
  inp.click();
}

/* ---------- small popup menu (kebab / import) ---------- */
function closeMenu() { const m = document.getElementById('ember-menu'); if (m) m.remove(); }
function showMenu(anchor, items) {
  closeMenu();
  const m = document.createElement('div');
  m.className = 'ember-menu'; m.id = 'ember-menu';
  for (const it of items) {
    const d = document.createElement('div');
    d.className = 'ember-menu-item'; d.textContent = it.label;
    d.onclick = ev => { ev.stopPropagation(); closeMenu(); it.fn(); };
    m.appendChild(d);
  }
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 190)) + 'px';
  m.style.top = (r.bottom + 4) + 'px';
  setTimeout(() => document.addEventListener('click', closeMenu, { once: true }), 0);
}

/* ---------- in-app dialogs (2042) ----------
 * Electron does not implement window.prompt/confirm (they silently
 * return null/false), which silently killed the import, rename,
 * delete and update flows that used them. These DOM dialogs are the
 * replacements; both return Promises. */
function emberDialog(message, withInput, initial, inputType, imageDataUrl, opts) {
  /* BUILD 2048 (A-9): a dialog may carry a KIND (opts.kind).
   * Only 'signin'-kind dialogs are programmatically dismissable
   * (see dismissEmberDialog) — a generic prompt/confirm open
   * during navigation must survive render() instead of being
   * cancelled out from under the user. */
  const dialogKind = (opts && opts.kind) || null;
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'ember-dialog-wrap';
    const panel = document.createElement('div');
    panel.className = 'ember-dialog';
    const label = document.createElement('div');
    label.className = 'ember-dialog-msg'; label.textContent = message;
    panel.appendChild(label);
    /* BUILD 2048J (H4): an optional image rendered IN the
     * dialog — the Mozilla need_captcha prompt carries the
     * core's captcha data-URL here, so the challenge the user
     * must answer is the one on screen, not an image in a
     * window main already closed. */
    if (imageDataUrl) {
      const img = document.createElement('img');
      img.className = 'ember-dialog-captcha'; img.src = imageDataUrl;
      img.alt = 'CAPTCHA challenge from the Mozilla core';
      panel.appendChild(img);
    }
    let input = null;
    if (withInput) {
      input = document.createElement('input');
      input.className = 'ember-dialog-input'; input.type = inputType || 'text';
      input.value = initial || '';
      panel.appendChild(input);
    }
    const row = document.createElement('div');
    row.className = 'ember-dialog-row';
    const cancel = document.createElement('button');
    cancel.className = 'ember-dialog-btn'; cancel.textContent = 'Cancel';
    const ok = document.createElement('button');
    ok.className = 'ember-dialog-btn ok'; ok.textContent = 'OK';
    row.appendChild(cancel); row.appendChild(ok);
    panel.appendChild(row);
    wrap.appendChild(panel);
    document.body.appendChild(wrap);
    const done = val => {
      if (emberDialog._dismiss === dismiss) { emberDialog._dismiss = null; emberDialog._dismissKind = null; }
      wrap.remove(); document.removeEventListener('keydown', onKey, true); resolve(val);
    };
    /* BUILD 2048 G5 (N3): a programmatic dismiss — the
     * sign-in answer prompt must not outlive its race (the
     * flow's deadline/cancel settles the race, and render()
     * or the flow's settle dismisses the dialog itself,
     * resolving it as a dismissal). Only the LATEST open
     * dialog is dismissable this way. BUILD 2048 (A-9): the
     * dismiss is recorded WITH its kind; dismissEmberDialog
     * only fires it for 'signin'-kind dialogs. */
    const dismiss = () => done(withInput ? null : false);
    emberDialog._dismiss = dismiss;
    emberDialog._dismissKind = dialogKind;
    const onKey = ev => {
      if (ev.key === 'Escape') { ev.stopPropagation(); done(withInput ? null : false); }
      if (ev.key === 'Enter') { ev.stopPropagation(); done(withInput ? input.value : true); }
    };
    document.addEventListener('keydown', onKey, true);
    cancel.onclick = () => done(withInput ? null : false);
    ok.onclick = () => done(withInput ? input.value : true);
    wrap.addEventListener('mousedown', ev => { if (ev.target === wrap) done(withInput ? null : false); });
    if (input) { input.focus(); input.select(); } else ok.focus();
  });
}
/* BUILD 2048 G5 (N3): dismiss the currently open emberDialog
 * (if any) as a dismissal — used by render() and by the
 * Mozilla sign-in flow's settle paths so an answer prompt
 * never outlives the race that opened it.
 * BUILD 2048 (A-9): SCOPED to the sign-in prompt — only a
 * dialog opened with kind 'signin' is dismissed here. The
 * pre-fix singleton dismissed ANY open dialog (rename, HWID,
 * budget prompts…) whenever a service event re-rendered,
 * silently cancelling it and losing typed input. Generic
 * prompts/confirms survive render() now. */
function dismissEmberDialog() {
  if (typeof emberDialog._dismiss === 'function' && emberDialog._dismissKind === 'signin') emberDialog._dismiss();
}
const emberPrompt = (message, initial, inputType, imageDataUrl, opts) => emberDialog(message, true, initial, inputType, imageDataUrl, opts);
const emberConfirm = message => emberDialog(message, false);

/* ---------- account page ---------- */
/* BUILD 2048 (A-10): extractRail() is DELETED — it had zero
 * callers and the rail it extracted no longer exists anywhere
 * (the shipped templates carry the Center Stage frame, A-5). */

/* ---------- Center Stage frame (BUILD 2044, F5 fidelity) ----------
 * The approved win-cs compositions have NO left rail: the EMBER
 * wordmark in the top bar is Home, the top-right overlay icons
 * are Servers / Settings / Account, and the nine engines ride a
 * bottom-centre glass DOCK. BUILD 2048 (A-5): templates.json
 * SHIPS this frame — the markup render() paints is already the
 * post-frame shape (brand in the titlebar, no rail, no wide
 * CONNECT bar, Home carries the
 * corner stats + emergency link, Servers carries the wideband
 * .srvhead, every stage ends with botshade + dock). dockHTML()
 * below is the single source the shipped templates were baked
 * from, and the JS-rendered pages (account, logs) append it
 * directly; applyFrame() is a verifying no-op. */
const DOCK_ORDER = ['v2ray', 'mozilla', 'lantern', 'wireguard', 'warp', 'masque', 'psiphon', 'openvpn', 'urnetwork'];
const DOCK_ICONS = {
  v2ray: '<path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5L13 2z"/>',
  mozilla: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.7 2.6 4 5.6 4 9s-1.3 6.4-4 9c-2.7-2.6-4-5.6-4-9s1.3-6.4 4-9z"/>',
  lantern: '<rect x="7" y="3" width="10" height="18" rx="3"/><path d="M10 8h4M10 16h4"/>',
  wireguard: '<path d="M12 2 4 5.5V11c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5.5L12 2z"/>',
  warp: '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 3v4h-4"/>',
  masque: '<path d="M12 3c1 3.5-3.5 5.6-3.5 9.5a3.5 3.5 0 0 0 7 0c0-1.2-.5-2.2-1.2-3.2-.9 1-1.4 1.3-1.4 1.3.3-2.3-.2-5-0.9-7.1z"/><path d="M12 21a6.5 6.5 0 0 1-6.5-6.5c0-1 .2-2 .6-2.9"/>',
  psiphon: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8a9.2 9.2 0 1 1-6.5 2.7"/><path d="M12 6.4a5.6 5.6 0 1 0 5.6 5.6"/>',
  openvpn: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
  urnetwork: '<circle cx="6" cy="12" r="2.6"/><circle cx="17.5" cy="5.5" r="2.6"/><circle cx="17.5" cy="18.5" r="2.6"/><path d="M8.3 10.8 15.2 6.7M8.3 13.2l6.9 4.1"/>',
};
function dockHTML() {
  const items = DOCK_ORDER.map(eng =>
    '<div class="dockitem" data-eng="' + eng + '" title="' + esc(ENGINE_LABEL[eng]) + '">' +
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    DOCK_ICONS[eng] + '</svg><span class="nm">' + esc(ENGINE_LABEL[eng]) + '</span>' +
    '<span class="ddot"></span></div>').join('');
  /* BUILD 2051 (Burning Route): the STRETCHED bottom bar — the
   * engine strip, a divider, the SESSION / EXIT stats and the
   * compact round connect button — since the 2051 scalefix
   * (owner order 2026-12-01) it is the ONLY connect control on
   * every page. Wired in wireControls (#route-connect →
   * toggleConnect) and painted in paintRouteBar (.lit only on
   * the proof-earned Connected word). */
  return '<div class="routebar"><div class="dock">' + items + '</div>' +
    '<div class="vdiv"></div>' +
    '<div class="barstat sess"><div class="micro-f">Session</div><div class="v" id="route-session">—</div></div>' +
    '<div class="barstat exit"><div class="micro-f">Exit</div><div class="v" id="route-exit">—</div></div>' +
    '<div class="sp"></div>' +
    '<div class="cwrap"><div class="cl"><div class="a" id="route-connect-word">Connect</div>' +
    '<div class="b" id="route-connect-sub">—</div></div>' +
    '<button class="route-cbtn" id="route-connect" title="Connect / disconnect">' +
    '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round"><path d="M12 3v8"/><path d="M6.2 6.3a8 8 0 1 0 11.6 0"/></svg></button></div></div>';
}
/* Session start per engine, for the Home corner SESSION clock.
 * Written by the engineState listener in boot(); a boot-adopted
 * session starts its clock at adoption (honest: unknown before). */
const sessionStartByEngine = {};
function fmtElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return hh + ':' + mm + ':' + ss;
}
/* applyFrame: BUILD 2048 (A-5) — a VERIFYING no-op. The frame
 * used to be built here by mutating the templates' rejected
 * rail/wide-bar markup on every render; the shipped templates
 * (and the JS-rendered account/logs pages) now carry the final
 * Center Stage frame directly, so there is nothing to mutate.
 * What remains is the drift alarm the mutation era lacked: if
 * a future template edit resurrects the old frame or drops a
 * frame marker, this names it in the console instead of the
 * mutation silently papering over it. The final-DOM lock lives
 * in repair2048m-stub-test.cjs (A-5). */
function applyFrame() {
  const stage = document.querySelector('#app .stage');
  if (!stage) return;
  const drift = [];
  if (stage.querySelector('.rail')) drift.push('rail');
  if (stage.querySelector('.bar')) drift.push('wide-bar');
  if (stage.querySelector('.winbtns')) drift.push('winbtns');
  if (!stage.querySelector('.brand')) drift.push('brand-missing');
  if (!stage.querySelector('.routebar')) drift.push('routebar-missing');
  if (!stage.querySelector('.botshade')) drift.push('botshade-missing');
  if (drift.length && typeof console !== 'undefined' && typeof console.warn === 'function') {
    console.warn('Ember frame drift on ' + currentScreen + ': ' + drift.join(', '));
  }
}

/* ---------- shared titlebar (Round-1 F2) ----------
 * The JS-rendered pages (account, logs) carry the SAME titlebar
 * markup as the templates: the .brand EMBER wordmark (Home)
 * plus the .tr utility icons. (The #win-min/#win-max/#win-close
 * window controls are NOT here — see the F3 note below.) One
 * constant, used by both
 * renderers; render() calls wireWindowControls() on every render,
 * so the controls bind on these pages exactly as on templated ones. */
const TITLEBAR_HTML = `<div class="titlebar"><div class="brand" title="Home"><span class="word">EMBER</span><span class="dot"></span></div><div class="tr"><div class="icobtn"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#C9C9CC" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/></svg></div><div class="icobtn"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#C9C9CC" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1"/></svg></div><div class="avatar">R</div></div></div>`;
/* BUILD 2044 (F3): the #win-min/#win-max/#win-close buttons are
 * NOT part of this markup any more. They live in the unscaled
 * #win-controls overlay in index.html (outside the fitStage-
 * scaled .stage): -webkit-app-region hit regions inside a
 * transform-scaled subtree are computed in unscaled coordinates,
 * which is the prime suspect for the owner's dead window
 * controls at 1280x720 effective (scale 0.8) — the 2042 proofs
 * ran at scale 1.0, where the two coordinate systems coincide.
 * render() also strips any .winbtns the templates still carry,
 * so the overlay holds the only #win-* elements in the DOM. */

function accountHTML() {
  // BUILD 2044 (F5 fidelity): the win-cs-account composition —
  // centred avatar hero over two cards. Every id and data-action
  // of the old page is preserved (acct-ver, update-word, acct-svc,
  // acct-svc-val, the update button).
  return `<div class="stage"><div class="map"><img src="../assets/map_backdrop_home.webp" alt=""></div><div class="faint"></div>
  ${TITLEBAR_HTML}
  <div class="content"><div class="accthero"><div class="micro-o csline">Tab · Account</div>
  <div class="acctavatar">R</div>
  <div class="hero" style="margin-top:12px"><div class="word" style="font-size:44px">Account</div>
  <div class="sub">Rayan · Ember account — this machine</div></div></div>
  <div class="cards">
    <div class="gcard">
      <div class="head"><span class="micro">This machine</span><span class="tag grey">Windows</span></div>
      <div class="big">Ralysnd Ember <span id="acct-ver">2.2.0</span></div>
      <div class="line">Nine engines, one host, one map. Protection state and updates for this PC live here.</div>
      <div class="footrow"><button class="chipbtn o" data-action="update">Check for updates</button></div>
    </div>
    <div class="gcard">
      <div class="head"><span class="micro">Status</span></div>
      <div class="rows" style="margin-top:6px;background:none;border:none;padding:0">
        <div class="krow"><div class="t"><div class="nm">Update status</div><div class="ds" id="update-word">Not checked yet.</div></div><div class="val"></div></div>
        <div class="krow"><div class="t"><div class="nm">Ember host</div><div class="ds" id="acct-svc">State unknown.</div></div>
        <div class="val" id="acct-svc-val"></div></div>
      </div>
    </div>
  </div></div><div class="botshade"></div>${dockHTML()}</div>`;
}

/* BUILD 2049 (Item 1, D6): the Mozilla status refresh cadence
 * while the Mozilla page is open — the mobile host polls
 * /api/status continuously (2 s foreground); the page paint
 * re-reads status on the same cadence so pass_expires_at is
 * current when a connect tap lands. The interval is owned by
 * render(): started by the Mozilla page paint, stopped by
 * every render (stopMozillaStatusPolling above). */
let mozillaStatusTimer = null;
function stopMozillaStatusPolling() {
  if (mozillaStatusTimer) { mozillaStatusTimer.stop(); mozillaStatusTimer = null; }
}
function startMozillaStatusPolling() {
  stopMozillaStatusPolling();
  mozillaStatusTimer = telemetryEvery(() => {
    if (currentScreen !== 'mozilla') { stopMozillaStatusPolling(); return; }
    paintMozillaAccount().catch(() => {});
  }, 2000);
}
function render() {
  /* BUILD 2048 G5 (N3): a re-render dismisses an open SIGN-IN
   * answer prompt — it must not outlive the page/race that
   * opened it (it resolves as a dismissal). BUILD 2048 (A-9):
   * dismissEmberDialog is scoped to that prompt's kind; generic
   * prompts/confirms survive the re-render. */
  dismissEmberDialog();
  stopUrPolling(); // UR polling lives only while its page is shown (task 10)
  stopMozillaStatusPolling(); // BUILD 2049 (D6): the Mozilla status refresh lives only while its page is shown
  // BUILD 2047 (item 3): capture scroll/focus BEFORE the swap.
  const savedScroll = captureScrollState();
  const prevScreen = currentScreen;
  currentScreen = route();
  /* BUILD 2048J (M4) + BUILD 2053 (Mozilla, M4): navigating
   * AWAY from the Mozilla page ABANDONS an in-flight sign-in —
   * the poll is tied to the page's lifecycle, so following
   * stops and the view closes, but page-leave is lifecycle
   * teardown, NOT a deliberate user cancel: NO core session
   * DELETE (abandonSignInFlow; the core's own 15-min bound
   * ends the abandoned session). */
  if (prevScreen === 'mozilla' && currentScreen !== 'mozilla' &&
      CTRLS.mozilla && typeof CTRLS.mozilla.abandonSignInFlow === 'function') {
    CTRLS.mozilla.abandonSignInFlow().catch(() => {});
  }
  let html;
  if (currentScreen === 'account') html = accountHTML();
  else if (currentScreen === 'logs') html = logsHTML();
  else html = templates[currentScreen] || templates.home;
  document.getElementById('app').innerHTML = html;
  // BUILD 2048 (A-5): the painted markup IS the approved Center
  // Stage frame — templates.json ships it and the JS-rendered
  // pages build it (the unscaled overlay in index.html owns the
  // window controls, so no template carries .winbtns). The old
  // runtime mutation (strip .winbtns/.rail/.bar, inject brand/
  // dock) is gone; applyFrame() only VERIFIES the final frame.
  applyFrame();
  if (window.__shootConnected) {
    engineState.set('v2ray', currentScreen === 'home-connected' ? 'Connected' : 'Idle');
  }
  fitStage();
  document.querySelectorAll('.map img').forEach(img => { img.src = '../assets/map_backdrop_home.webp'; });
  wireRail(); wireTopbar(); wireWindowControls(); wireControls(); refreshRailStates(); refreshConnectBar(); refreshServiceBar();
  if (pendingCardScroll && currentScreen === 'settings') {
    const t = pendingCardScroll; pendingCardScroll = null; scrollToCard(t);
  } else {
    // BUILD 2047 (item 3): a same-screen re-render keeps the
    // user's scroll offset (and focus, when the focused element
    // survives the swap with the same id). A pending card jump
    // above is an explicit navigation and wins over the restore.
    restoreScrollState(savedScroll);
    if (savedScroll.activeId) {
      const f = document.getElementById(savedScroll.activeId);
      if (f && f.focus) f.focus();
    }
  }
  const v = document.getElementById('acct-ver'); if (v && meta.version) v.textContent = meta.version;
}

// The stage is a fixed 1440x900 composition; scale it to the
// window by the SMALLER of the two axis ratios and centre the
// scaled box on both axes. The stage is absolutely positioned
// with transform-origin 0 0, so left/top place the scaled box
// directly: left = (vw - 1440*s)/2, top = (vh - 900*s)/2. At
// 1440x900 that is scale 1 with zero offset — pixel-identical
// to the unscaled composition. (Scaling by width alone, with
// the stage anchored top-left, clipped the bottom ~80px at
// 1280x720: the home state bar and the rail ACCOUNT footer.)
// The .svcbar is position:fixed OUTSIDE the stage, so it is
// unaffected by the scale and stays visible/clickable.
function fitStage() {
  const stage = document.querySelector('.stage');
  if (!stage) return;
  // FIX-ADV L5: clamp the upscale to 1.5 — beyond that the fixed
  // 1440x900 stage (including the raster map backdrop) just goes
  // soft and compositing gets heavy; the letterbox centring
  // below absorbs the slack on very large displays.
  const s = Math.min(window.innerWidth / 1440, window.innerHeight / 900, 1.5);
  stage.style.left = ((window.innerWidth - 1440 * s) / 2) + 'px';
  stage.style.top = ((window.innerHeight - 900 * s) / 2) + 'px';
  stage.style.transform = `scale(${s})`;
}
window.addEventListener('resize', fitStage);
if (window.visualViewport) window.visualViewport.addEventListener('resize', fitStage);

/* BUILD 2044 (F5 fidelity): the rail rows are gone — the same
 * per-engine state now rides the DOCK items: .sel marks the
 * engine in focus (its own page; on Home/Settings the selected
 * engine, as the win-cs samples show; nothing selected on
 * Servers/Account/Logs), the state dot lights on a live engine,
 * and the item tooltip carries the exact state word the rail
 * used to print (Connected reads ON, the open page's idle engine
 * reads Open). The protection word still goes to the tray via
 * setProtection, exactly as the rail foot did. */
function refreshRailStates() {
  let selEng = ENGINES.includes(currentScreen)
    ? engineOf(currentScreen)
    : (currentScreen === 'home' || currentScreen === 'home-connected' || currentScreen === 'settings')
      ? engineOf('home') : null;
  // EmberWarp and MASQUE are two faces of one engine — the dock
  // carries the single MASQUE item for both screens.
  if (selEng === 'emberwarp') selEng = 'masque';
  document.querySelectorAll('.dockitem').forEach(item => {
    const eng = item.getAttribute('data-eng');
    if (!eng) return;
    let word = engineState.get(eng);
    // Liveness is exact-word equality (audit C4): 'Disconnected'
    // must never light the live dot. Tested BEFORE the ON remap.
    const liveWord = isConnectedWord(word);
    // BUILD 2047 (item 2): an in-flight engine blinks its dock dot.
    const busyWord = isInFlightWord(word);
    if (word === 'Connected') word = 'On';
    const onOwnPage = ENGINES.includes(currentScreen) && engineOf(currentScreen) === eng;
    if ((word === 'Idle' || word === 'IDLE') && onOwnPage) word = 'Open';
    const dot = item.querySelector('.ddot');
    if (dot) { dot.classList.toggle('live', liveWord); dot.classList.toggle('busy', busyWord); }
    item.classList.toggle('sel', eng === selEng);
    item.title = (ENGINE_LABEL[eng] || eng) + ' — ' + word;
  });
  const live = engineState.anyLive();
  window.ember.setProtection(live ? 'Protected' : 'Not protected');
}

/* ---------- honest page painting (Round-1 F5: the fiction purge) ----------
 * Templates carry honest empty states only. Every dynamic slot is
 * painted here at render time from real state — store.profiles,
 * store.settings, store.subscriptions, store.urnetworkAccounts,
 * the controllers / engineState — or left at its empty state.
 * Nothing below invents a value: a slot with no real source
 * paints '—'. */
function fmtStat(bytes) {
  const s = fmtBytes(bytes || 0);
  const m = /^([\d.]+)\s*(.*)$/.exec(s);
  return m ? { n: m[1], u: m[2] } : { n: s, u: '' };
}
function setStat(card, label, value) {
  if (!card) return;
  card.querySelectorAll('.stat').forEach(st => {
    const l = st.querySelector('.l'); const n = st.querySelector('.n');
    if (l && n && l.textContent.trim().toLowerCase() === label) {
      if (value === null) { n.innerHTML = '—'; return; }
      const f = fmtStat(value);
      n.innerHTML = esc(f.n) + (f.u ? '<small> ' + esc(f.u) + '</small>' : '');
    }
  });
}
function cardByHead(root, re) {
  return [...root.querySelectorAll('.gcard')].find(c => {
    const h = c.querySelector('.head .micro');
    return h && re.test(h.textContent);
  }) || null;
}
function setCard(card, tag, big, line) {
  if (!card) return;
  const t = card.querySelector('.head .tag');
  if (t && tag !== null) t.textContent = tag;
  const b = card.querySelector('.big');
  if (b && big !== null) b.textContent = big;
  const l = card.querySelector('.line');
  if (l && line !== null) l.textContent = line;
}
function krowVal(nameRe) {
  const row = [...document.querySelectorAll('#app .krow')].find(r => {
    const nm = r.querySelector('.nm');
    return nm && nameRe.test(nm.textContent);
  });
  return row ? row.querySelector('.val') : null;
}
/* FIX-ROUND5: the last suffix composed for each screen, cached so
 * the engineState listener can re-compose ONLY this line when a
 * state word changes under a page that stays open (a disconnect
 * completing on its own engine page left the sentence reading
 * "Status connected — …" while the pill already said CONNECT).
 * Keyed by screen: each engine page's suffix is its own. */
const heroSubSuffixByScreen = {};
function setHeroSub(suffix) {
  if (suffix !== undefined) heroSubSuffixByScreen[currentScreen] = suffix;
  else suffix = heroSubSuffixByScreen[currentScreen];
  const sub = document.querySelector('#app .hero .sub');
  if (!sub) return;
  const eng = engineOf(currentScreen);
  const word = eng ? engineState.get(eng) : 'Idle';
  const wtxt = word === 'Idle' ? 'disconnected' : String(word).toLowerCase();
  // BUILD 2044 (F5 fidelity): the sample's sub-line LEADS with
  // the state word ("DISCONNECTED — 24 CONFIGS READY · …"); the
  // tracked-caps styling is in CSS (.hero .sub).
  sub.innerHTML = '<b>' + esc(wtxt) + '</b>' + (suffix ? ' — ' + esc(suffix) : '');
}
/* The Home corner stats, from real state only (BUILD 2044, F5
 * fidelity — they replace the old bottom info bar):
 * SESSION = the connected profile's persisted traffic counters
 * + the session clock (sessionStartByEngine); EXIT = the
 * connected profile's name + its last ping. Exit IP has no live
 * source in the shell (no exit probe) and stays '—'. The
 * home-connected exit marker shows only while connected, and
 * its label is the real profile name — never the template's
 * baked sample place. */
function paintBarCells(eng, connected) {
  const p = connected ? selectedProfileFor(eng) : null;
  const sessText = 'UP ' + (p ? fmtBytes(p.upBytes || 0) : '—') +
    ' · DOWN ' + (p ? fmtBytes(p.downBytes || 0) : '—');
  const sess = document.getElementById('cs-session');
  if (sess) {
    const t = sess.querySelector('.cs-sess-time');
    sess.innerHTML = sessText +
      ' · <span class="cs-sess-time">' + (t ? t.textContent : '00:00:00') + '</span>';
  }
  /* BUILD 2051: the route bar's SESSION / EXIT stats carry the
   * same real values as the Home chips — one source, two
   * surfaces, never a second (invented) number. */
  const rSess = document.getElementById('route-session');
  if (rSess) {
    /* The bar's compact form (the sample's "0 MB up · 0 MB down"):
     * a live session's real counters, zero when there is none. */
    rSess.textContent = fmtBytes(p ? (p.upBytes || 0) : 0) + ' up · ' + fmtBytes(p ? (p.downBytes || 0) : 0) + ' down';
  }
  const exitText = connected
    ? (p ? p.name : (ENGINE_LABEL[eng] || eng)) + ' · — · ' +
      (p && p.ping != null ? p.ping + ' ms' : '—')
    : '— · No tunnel';
  const exit = document.getElementById('cs-exit');
  if (exit) exit.textContent = exitText;
  const rExit = document.getElementById('route-exit');
  if (rExit) {
    /* The bar's compact form: the exit NAME only (the chip
     * above carries name · ping in full). */
    rExit.textContent = connected ? (p ? p.name : (ENGINE_LABEL[eng] || eng)) : '— · No tunnel';
  }
  /* BUILD 2051 (Burning Route): the exit marker + arc are drawn
   * (UNLIT) whenever an exit is selected — the route sample's
   * idle state — and the arc BURNS (.lit) only on the same
   * proof-earned Connected word that lights the connect
   * controls. Nothing paints connected that isn't proven. */
  const sel = selectedProfileFor(eng);
  document.querySelectorAll('.exit-marker').forEach(el => {
    el.style.display = (connected || sel) ? '' : 'none';
    const lbl = el.querySelector('.label');
    if (lbl && (connected || sel)) lbl.textContent = p ? p.name : (sel ? sel.name : (ENGINE_LABEL[eng] || ''));
  });
  document.querySelectorAll('.route-arc').forEach(el => {
    el.style.display = (connected || sel) ? '' : 'none';
    el.classList.toggle('lit', connected);
  });
  document.querySelectorAll('.ptlabel-exit').forEach(el => {
    el.style.display = (connected || sel) ? '' : 'none';
    const v = el.querySelector('.v');
    if (v && (connected || sel)) v.textContent = p ? p.name : (sel ? sel.name : '');
  });
}
const ROUTING_LABELS = { 'global': 'Global', 'bypass-lan': 'Bypass LAN', 'bypass-iran': 'Bypass Iran', 'direct-all': 'Direct all' };
function paintEnginePage() {
  const eng = currentScreen;
  if (!ENGINES.includes(eng)) return;
  const profiles = store.profiles || [];
  // BUILD 2044 (F5 fidelity): engines whose branch below does
  // not compose its own hero suffix (lantern, warp, emberwarp,
  // masque, psiphon, urnetwork) keep the template's baked one —
  // seed the suffix cache from it (minus the old "Status <b>…</b>
  // —" lead) so setHeroSub normalises the line and later state
  // changes re-compose it instead of dropping it.
  if (heroSubSuffixByScreen[eng] === undefined) {
    const sub0 = document.querySelector('#app .hero .sub');
    const m = sub0 && /—\s*([\s\S]*)$/.exec(sub0.textContent || '');
    if (m) heroSubSuffixByScreen[eng] = m[1].trim();
  }
  if (eng === 'v2ray') {
    const mine = profiles.filter(p => p.engine === 'v2ray');
    const p = selectedProfileFor('v2ray');
    setHeroSub(mine.length
      ? mine.length + ' config(s) on this machine; the selected one is on the bar\u2019s power button.'
      : 'no configs yet; import one on the Servers page.');
    const card = cardByHead(document, /selected config/i);
    if (p) {
      const bits = [p.address + ':' + p.port];
      if (p.ping != null) bits.push('last ping ' + p.ping + ' ms');
      setCard(card, (PROTO_LABEL[p.protocol] || p.protocol) + (p.security ? ' · ' + p.security : ''),
        p.name, bits.join(' · ') + '. The bar\u2019s power button runs this config; Servers holds the full list.');
    }
    const sess = cardByHead(document, /session/i);
    setStat(sess, 'uploaded', profiles.reduce((a, x) => a + (x.upBytes || 0), 0));
    setStat(sess, 'downloaded', profiles.reduce((a, x) => a + (x.downBytes || 0), 0));
    setStat(sess, 'exit', null);
    const line = sess && sess.querySelector('.line');
    if (line) line.textContent = 'Per-config traffic is counted and kept, as on Android — ' + profiles.length + ' config(s) on this machine.';
    const subVal = krowVal(/subscriptions/i);
    if (subVal) subVal.innerHTML = (store.subscriptions || []).length + ' list(s) <span class="chev">›</span>';
    const rtVal = krowVal(/^routing$/i);
    if (rtVal) rtVal.innerHTML = esc(ROUTING_LABELS[settingGet('routingPreset')] || 'Global') + ' <span class="chev">›</span>';
    const dnsVal = krowVal(/^dns$/i);
    if (dnsVal) {
      const dp = settingGet('dnsPreset');
      dnsVal.innerHTML = esc(dp === 'cloudflare' ? 'Cloudflare' : dp === 'custom' ? 'Custom' : 'Global') + ' <span class="chev">›</span>';
    }
  } else if (eng === 'mozilla') {
    setHeroSub('account state is read from the running core.');
    paintMozillaAccount();
    startMozillaStatusPolling(); // BUILD 2049 (D6): status refresh while the page is open
    paintMozillaLocations().catch(() => {});
    const sess = cardByHead(document, /session/i);
    setStat(sess, 'uploaded', null); setStat(sess, 'downloaded', null); setStat(sess, 'exit', null);
  } else if (eng === 'lantern') {
    const priv = (store.lantern && (store.lantern.privateServer || store.lantern.selectedServer)) || null;
    const card = cardByHead(document, /private server/i);
    if (priv) {
      setCard(card, 'Added', typeof priv === 'string' ? priv : (priv.name || 'Your own Lantern server'),
        'Added by lantern:// link. When selected, Lantern exits through your server instead of the public network.');
      const fr = card && card.querySelector('.footrow');
      if (fr) fr.innerHTML = '<span class="chipbtn o">Use this server</span><span class="chipbtn">Remove</span>';
    }
    const sess = cardByHead(document, /session/i);
    setStat(sess, 'uploaded', null); setStat(sess, 'downloaded', null); setStat(sess, 'exit', null);
    CTRLS.lantern.selected().then(sel => {
      const val = krowVal(/server selection/i);
      if (val && sel) val.innerHTML = esc(sel.name || sel.id || sel.serverId || 'Automatic') + ' <span class="chev">›</span>';
    }).catch(() => {});
  } else if (eng === 'wireguard') {
    const mine = profiles.filter(p => p.engine === 'wireguard');
    const p = selectedProfileFor('wireguard');
    setHeroSub(mine.length
      ? mine.length + ' tunnel(s) imported; the selected one is on the bar\u2019s power button.'
      : 'no tunnels imported yet.');
    const card = cardByHead(document, /selected tunnel/i);
    if (p) {
      const awg = /^\s*(Jc|Jmin|Jmax|S1|S2|H1)\s*=/im.test(p.confText || '');
      const allowed = /AllowedIPs\s*=\s*([^\n]+)/i.exec(p.confText || '');
      setCard(card, awg ? 'AmneziaWG' : 'WireGuard', p.name,
        'Endpoint ' + p.address + ':' + p.port + (allowed ? ' · Allowed IPs ' + allowed[1].trim() : '') +
        '. The AmneziaWG parameters ride inside the config, untouched.');
    }
    const sess = cardByHead(document, /session/i);
    setStat(sess, 'uploaded', p && (p.upBytes || 0) > 0 ? p.upBytes : null);
    setStat(sess, 'downloaded', p && (p.downBytes || 0) > 0 ? p.downBytes : null);
    setStat(sess, 'last handshake', null);
  } else if (eng === 'warp') {
    const p = CTRLS.warp.profile || store.warpProfile;
    const card = cardByHead(document, /cloudflare warp/i);
    if (p) {
      setCard(card, 'Registered', 'WARP',
        'Registered with Cloudflare — endpoint ' + (p.endpoint || '—') + '. The tunnel itself is an ordinary WireGuard profile on the WireGuard engine.');
    } else {
      setCard(card, 'Not registered', 'WARP',
        'Not registered yet — Register mints this device\u2019s WARP identity with Cloudflare; the tunnel then runs as a WireGuard profile on the WireGuard engine.');
    }
    const sess = cardByHead(document, /session/i);
    setStat(sess, 'uploaded', null); setStat(sess, 'downloaded', null); setStat(sess, 'exit', null);
    /* BUILD 2055 (WS2): the endpoint scan panel (scan
     * control + verified winners from warpProbeResults). */
    paintWarpEndpoints().catch(() => {});
  } else if (eng === 'emberwarp' || eng === 'masque') {
    const pick = settingGet('emberwarpEngine') || 'aether';
    const other = pick === 'aether' ? 'usque' : 'aether';
    const card = cardByHead(document, /masque core/i);
    setCard(card, pick + '.exe', null,
      'Connect-IP over HTTP/3, run by ' + pick + '.exe; ' + other + '.exe remains as the explicit alternate pick. EmberWarp and MASQUE are the two faces of this one engine.');
    if (card) card.querySelectorAll('.footrow .chipbtn').forEach(b => {
      b.classList.toggle('o', b.textContent.trim().toLowerCase() === eng);
    });
    const cpVal = krowVal(/core pick/i);
    if (cpVal) cpVal.innerHTML = esc(pick) + ' <span class="chev">›</span>';
    const sess = cardByHead(document, /session/i);
    setStat(sess, 'uploaded', null); setStat(sess, 'downloaded', null); setStat(sess, 'exit', null);
  } else if (eng === 'psiphon') {
    const sess = cardByHead(document, /session/i);
    setStat(sess, 'uploaded', null); setStat(sess, 'downloaded', null); setStat(sess, 'exit', null);
  } else if (eng === 'openvpn') {
    const mine = profiles.filter(p => p.engine === 'openvpn');
    const p = selectedProfileFor('openvpn');
    setHeroSub(mine.length
      ? mine.length + ' profile(s) imported; the selected one is on the bar\u2019s power button.'
      : 'no profiles imported yet.');
    const card = cardByHead(document, /selected profile/i);
    if (p) {
      const proto = /^\s*proto\s+(\S+)/im.exec(p.configText || '');
      const auth = /^\s*auth\s+(\S+)/im.exec(p.configText || '');
      const bits = ['Remote ' + p.address + ':' + p.port];
      if (proto) bits.push(proto[1].toUpperCase());
      if (auth) bits.push('auth ' + auth[1]);
      setCard(card, '.ovpn', p.name, bits.join(' · ') + '. Imported profiles keep their own certificates and keys.');
    }
    const sess = cardByHead(document, /session/i);
    setStat(sess, 'uploaded', null); setStat(sess, 'downloaded', null); setStat(sess, 'exit', null);
  } else if (eng === 'urnetwork') {
    paintUrPage();
  }
  // Engines without their own setHeroSub call above get the
  // normalised line from the seeded suffix.
  if (['lantern', 'warp', 'emberwarp', 'masque', 'psiphon', 'urnetwork'].includes(eng)) setHeroSub();
}
/* BUILD 2049 (Item 1, D3) + WS-C (review H-6): the V2Ray
 * donor's hooks — the handoff's donor lifecycle needs a
 * SELECTED Xray config, which only app.js can build. WS-C:
 * the donor starts the v2ray FACE directly at controller
 * level — never through the toggleConnect funnel, whose catch
 * swallows a failure into the emergency dialog and leaves the
 * handoff burning its full 60 s donor wait on a donor that
 * already failed. The preparation mirrors the funnel's v2ray
 * branch exactly (selection, sing-box profiles, ByeDPI hop,
 * traffic session), every failure THROWS to the handoff
 * (fail-fast), and the starter RETURNS the controller it
 * actually started — the same object the donor wait reads
 * and the donor stop stops. */
async function startV2rayDonorFace() {
  const sb = CTRLS.singbox; // sing-box second core (hy2/tuic/naive/snell/anytls profiles)
  if (CTRLS.v2ray.running) return CTRLS.v2ray;
  if (sb && sb.running) return sb;
  const sel = selectedProfile();
  const p = (sel && (sel.engine === 'v2ray' || sel.engine === 'singbox')) ? sel : selectedProfileFor('v2ray');
  if (!p) throw new Error('No V2Ray config selected — import one on the Servers page first.');
  if (p.quarantined) throw new Error('Profile "' + p.name + '" is quarantined by the ping sweep — restore it on the Servers page first.');
  const proxyMode = settingGet('tunMode') === false;
  if (p.engine === 'singbox') {
    const sbCfg = EP.buildSingboxConfig(p, {
      remoteDns: settingGet('remoteDns'),
      dnsPreset: settingGet('dnsPreset'),
      dnsTransport: settingGet('dnsTransport'),
      localDns: settingGet('localDns'),
      listenAddress: settingGet('listenAddress'),
      lanSharing: settingGet('lanSharing'),
    });
    await sb.startWithConfig(JSON.stringify(sbCfg, null, 1), { proxyMode });
    trafficSession = { engine: 'v2ray', profileId: p.id, bytes: 0, down: 0, lastPersist: Date.now() };
    return sb;
  }
  if (!['vless', 'vmess', 'trojan', 'ss', 'socks'].includes(p.protocol)) {
    throw new Error('Profile "' + p.name + '" (' + p.protocol + ') cannot run on the Xray engine.');
  }
  const lanPass = settingGet('lanSharing')
    ? await window.ember.secrets.get('lanAuthPass').catch(() => null) : null;
  let hop = null;
  if (settingGet('byedpiHop') === true) {
    await BYEDPI.startForHop();
    v2rayHopActive = true;
    hop = { host: '127.0.0.1', port: BYEDPI.socksPort };
  }
  try {
    const cfg = EP.buildXrayConfig(p, {
      socksPort: (CTRLS.v2ray.cfg && CTRLS.v2ray.cfg.socksPort) || settingGet('socksPort'),
      remoteDns: settingGet('remoteDns'),
      domainStrategy: settingGet('domainStrategy'),
      routingPreset: settingGet('routingPreset'),
      sniffing: settingGet('sniffing'),
      fakeDns: settingGet('fakeDns'),
      dnsPreset: settingGet('dnsPreset'),
      dnsTransport: settingGet('dnsTransport'),
      localDns: settingGet('localDns'),
      listenAddress: settingGet('listenAddress'),
      lanSharing: settingGet('lanSharing'),
      lanAuth: lanPass ? { user: settingGet('lanAuthUser'), pass: lanPass } : null,
      trafficAccounting: settingGet('trafficAccounting'),
      hop,
    });
    await CTRLS.v2ray.start([], JSON.stringify(cfg, null, 1), { proxyMode });
  } catch (e) {
    if (v2rayHopActive) { v2rayHopActive = false; await BYEDPI.stopForHop().catch(() => {}); }
    throw e;
  }
  trafficSession = { engine: 'v2ray', profileId: p.id, bytes: 0, down: 0, lastPersist: Date.now() };
  return CTRLS.v2ray;
}
/* The donor stop (WS-C, H-6): stops the SAME object the start
 * started, through the same cleanup the funnel's own v2ray
 * disconnect performs — the face's stop, the ByeDPI hop
 * teardown, and the traffic session's end. */
async function stopV2rayDonorFace(face) {
  const sb = CTRLS.singbox;
  if (face && typeof face.stop === 'function') await face.stop();
  else if (sb && sb.running) await sb.stop();
  else await CTRLS.v2ray.stop();
  if (v2rayHopActive) { v2rayHopActive = false; await BYEDPI.stopForHop().catch(() => {}); }
  await endTrafficSession();
}
function wireMozillaDonorHooks() {
  if (!CTRLS.mozilla) return;
  CTRLS.mozilla.donorStartHook = async donor => {
    if (donor !== 'v2ray') return null;
    return startV2rayDonorFace();
  };
  CTRLS.mozilla.donorStopHook = async (donor, face) => {
    if (donor !== 'v2ray') return;
    await stopV2rayDonorFace(face);
  };
}
wireMozillaDonorHooks();
/* Mozilla account card from the core's own status (guardianStatus):
 * signed in only when the core reports an active account; the pass
 * is fresh only when its reported expiry is in the future. Any
 * failure (core not running, dashboard login) paints the honest
 * unknown state with the error as the reason. */
async function paintMozillaAccount() {
  const card = cardByHead(document, /account/i);
  if (!card) return;
  // BUILD 2044 (F2): the card always offers the real sign-in
  // action — including when the core is down (starting the core
  // is part of the action). Rebuilt here because the account
  // state above is painted asynchronously, after wireControls
  // ran; wireChipbtns is re-run so the new buttons are live.
  const fr = card.querySelector('.footrow');
  if (fr) {
    fr.innerHTML = '<span class="chipbtn o">Sign in</span><span class="chipbtn">Prepare now</span><span class="chipbtn">Sign out</span>';
    wireChipbtns();
  }
  try {
    /* BUILD 2049 (Item 1, D7): the paint ENSURES the core is
     * running first — "did not answer" is reserved for a core
     * that genuinely fails to answer after being started, not
     * for a merely stopped one. */
    await CTRLS.mozilla.ensureCoreRunning();
    const st = await CTRLS.mozilla.guardianStatus();
    const acct = st && st.active_account && (st.active_account.email || st.active_account.name);
    const exp = st && st.pass_expires_at ? Number(st.pass_expires_at) : 0;
    /* BUILD 2049 (Item 1, D6): freshness is the ONE shared
     * ≥5-minute predicate — the same one the connect gate
     * consults — not "any life left". */
    const fresh = window.EmberControllers.mozillaPassFreshEnough(exp, Date.now());
    if (acct) {
      setCard(card, 'Signed in', acct,
        'Guardian pass ' + (exp ? (fresh ? 'is fresh (expires ' + new Date(exp * 1000).toLocaleString() + ')' : 'is not fresh enough — the next connect bootstraps first, or Prepare renews it now') : 'state not reported by the core') +
        '. Sign-in tokens stay in the protected vault, never in plain files.');
      setHeroSub('signed in as ' + acct + ' — Guardian pass ' + (fresh ? 'fresh.' : 'not fresh.'));
    } else {
      setCard(card, 'Not signed in', 'Not signed in',
        'The core reports no active account. Sign-in tokens stay in the protected vault, never in plain files.');
      setHeroSub('not signed in — the core reports no active account.');
    }
    // G5 (contract): bootstrap / connect failure reasons from
    // GET /api/status are surfaced on the page in the core's own
    // words — never a silent dead panel.
    const failWords = [];
    if (st && st.connect_failure) failWords.push('Last connect failure (core): ' + st.connect_failure);
    if (st && st.proxy && st.proxy.wake_error) failWords.push('Mozilla connect error (core): ' + st.proxy.wake_error);
    if (failWords.length) paintMozillaError(new Error(failWords.join(' · ')));
    const gVal = krowVal(/guardian pass/i);
    if (gVal && exp) gVal.innerHTML = (fresh ? 'Fresh' : 'Not fresh') + ' <span class="chev">›</span>';
    paintMozillaBootstrapCard(st);
  } catch (e) {
    setCard(card, 'Unknown', 'Account state unknown',
      'The Mozilla core did not answer: ' + (e.message || e) +
      ' Sign in starts the core and opens Mozilla\u2019s own sign-in page; this app verifies the sign-in itself.');
    setHeroSub('account state unknown — the core did not answer.');
  }
}
/* URnetwork page (Round-1 F5 extension): the ACCOUNT card, SESSION
 * counters and the Managed profiles row all paint from the store;
 * the SDK engine-mode section is painted by wireUrEngineSection
 * from ur.status (and refreshes the Countries stat when the SDK
 * returns a real country list). No plan, balance or country claim
 * is ever baked in. */
function paintUrPage() {
  const accounts = store.urnetworkAccounts || [];
  const card = cardByHead(document, /account/i);
  if (accounts.length) {
    // FIX-ADV L2: say plainly WHICH account a connect will use —
    // the engine connects with the FIRST stored account's key
    // (there is no account picker in this build).
    setCard(card, accounts.length + ' account(s)', accounts[0].label || 'URnetwork account',
      accounts.length + ' account(s) on this machine; keys live in the DPAPI vault. The SDK engine connects with the first account (' +
      (accounts[0].label || 'URnetwork account') + '). Plan and balance come from the SDK session — see the engine state below.');
  }
  const managed = (store.profiles || []).filter(p => /^UR ·/.test(p.name || ''));
  const mpVal = krowVal(/managed profiles/i);
  if (mpVal) mpVal.innerHTML = managed.length + ' profile(s) <span class="chev">›</span>';
}

/* The connect bar mirrors the current engine's state word; the pill
 * flips between CONNECT and DISCONNECT. On Home the approved hero
 * state word (.heroword, Round-1 F3) carries the SAME live word —
 * written here, from the same engineState word, on every refresh:
 * Connected → CONNECTED, Idle → DISCONNECTED, any other state word
 * verbatim uppercased. The .herosub line carries the engine name. */
/* BUILD 2047 (item 2): the explicit in-flight status line —
 * "Connecting… <Engine>" (or "Stopping… <Engine>") rendered as
 * its own element under the hero / hero-wrap while the engine's
 * state word is in flight, and removed the moment the word
 * resolves (Connected / Idle / Failed / …). Created on demand
 * because render() rebuilds the DOM on every navigation. */
function paintConnectStatus(eng, word) {
  let el = document.getElementById('connect-status');
  if (!isInFlightWord(word)) { if (el) el.remove(); return; }
  if (!el) {
    const anchor = document.querySelector('#app .readout') || document.querySelector('#app .hero');
    if (!anchor || !anchor.parentNode) return;
    el = document.createElement('div');
    el.id = 'connect-status';
    el.className = 'connect-status';
    anchor.parentNode.insertBefore(el, anchor.nextSibling);
  }
  el.textContent = (String(word).trim().toLowerCase() === 'stopping' ? 'Stopping… ' : 'Connecting… ') +
    (ENGINE_LABEL[eng] || eng);
}
/* BUILD 2051: the route bar's connect cluster, painted from
 * the SAME engineState word as every other connect surface.
 * .lit (the burning button) is bound to isConnectedWord — the
 * proof-earned state; in-flight words get .connecting only.
 * On screens with no
 * engine of their own (Servers / Settings / Account / Logs)
 * the bar follows the selected engine, as the samples show it
 * present on every page. */
function paintRouteBar(barEng) {
  if (!barEng) return;
  const word = engineState.get(barEng);
  const connected = isConnectedWord(word);
  const inFlight = isInFlightWord(word);
  const btn = document.getElementById('route-connect');
  if (btn) {
    btn.classList.toggle('lit', connected);
    btn.classList.toggle('connecting', inFlight);
  }
  const w = document.getElementById('route-connect-word');
  if (w) w.textContent = connected ? 'Disconnect' : (inFlight ? 'Connecting…' : 'Connect');
  const s = document.getElementById('route-connect-sub');
  if (s) {
    const p = selectedProfileFor(barEng);
    s.textContent = (ENGINE_LABEL[barEng] || barEng) + (p ? ' · ' + p.name : '');
  }
}
function refreshConnectBar() {
  const eng = engineOf(currentScreen);
  if (!eng) { paintRouteBar(store.selectedEngine || 'mozilla'); return; }
  const word = engineState.get(eng);
  // BUILD 2047 (item 2): explicit status line for the whole
  // in-flight window, from tap to Connected/Failed. (The
  // pulse itself rides the bar button's .connecting, painted
  // in paintRouteBar — BUILD 2051 scalefix: the engine-page
  // ring is REMOVED by owner order 2026-12-01; the bar button
  // is the only connect control on every page.)
  const inFlight = isInFlightWord(word);
  paintConnectStatus(eng, word);
  // Exact word only (audit C4): 'Disconnected' contains 'connected'
  // and must keep the pill on CONNECT, never flip it to DISCONNECT.
  const connected = isConnectedWord(word);
  // BUILD 2044 (F5 fidelity): the hero word is WHITE tracked caps
  // in every state (the old green CONNECTED diverged from the
  // approved sample), and the sub-line composes the sample's
  // shape: ENGINE · PLACE — CONFIG · TAP THE RING TO …
  document.querySelectorAll('.heroword').forEach(w => {
    w.textContent = connected ? 'Connected' : (word === 'Idle' ? 'Disconnected' : word);
  });
  document.querySelectorAll('.herosub').forEach(el => {
    const p = connected ? selectedProfileFor(eng) : null;
    el.textContent = inFlight
      ? (String(word).trim().toLowerCase() === 'stopping' ? 'Stopping… ' : 'Connecting… ') + (ENGINE_LABEL[eng] || eng)
      : (ENGINE_LABEL[eng] || eng) +
        (p ? ' · ' + p.name : (connected ? '' : ' · auto server')) +
        (connected ? ' · tap the power button to disconnect' : ' · tap the power button to connect');
  });
  paintBarCells(eng, connected);
  // BUILD 2051 scalefix (owner order 2026-12-01): the .pill
  // paint loop is GONE with the ring it painted. The honesty
  // rule it carried — full-orange ONLY on the exact-word,
  // proof-earned Connected — now binds solely to the bar
  // button's .lit in paintRouteBar (isConnectedWord), and
  // in-flight words get .connecting there. One control, one
  // paint path.
  paintRouteBar(eng);
}

/* BUILD 2044 (F5 fidelity): the frame wiring that replaces the
 * rail's — the EMBER wordmark (Home), the dock items (the old
 * engine rows' exact behaviour: select + navigate; on Settings
 * the pick only re-renders so the engine section follows), and
 * the home emergency link. The top-bar overlay icons are wired
 * separately in wireTopbar (they persist across renders). */
function wireRail() {
  const brand = document.querySelector('#app .titlebar .brand');
  if (brand) brand.onclick = () => { location.hash = '#/home'; };
  document.querySelectorAll('.dockitem').forEach(item => {
    const eng = item.getAttribute('data-eng');
    if (!eng) return;
    item.style.cursor = 'pointer';
    item.onclick = async () => {
      await window.ember.store.set('selectedEngine', eng); store.selectedEngine = eng;
      // On Settings the engine pick only re-renders the page: the
      // engine section follows the selected engine (task UI-S-B1-4).
      if (currentScreen === 'settings') { render(); return; }
      location.hash = eng === engineOf('home') && currentScreen === 'home' ? '#/home' : '#/' + eng;
      if (currentScreen !== 'home') location.hash = '#/' + eng; else render();
    };
  });
  const em = [...document.querySelectorAll('.emlink')][0];
  if (em) em.onclick = () => toggleConnect(engineOf(currentScreen));
}
/* The #win-utils overlay (index.html) is the tab navigation:
 * Servers / Settings icon buttons + the Account avatar. The
 * elements persist across renders, so clicks bind once; the
 * .on active-tab rim is re-painted on every render. */
function wireTopbar() {
  const srv = document.getElementById('util-servers');
  const set = document.getElementById('util-settings');
  const acct = document.getElementById('util-account');
  if (srv && !srv.dataset.wired) { srv.dataset.wired = '1'; srv.onclick = () => { location.hash = '#/servers'; }; }
  if (set && !set.dataset.wired) { set.dataset.wired = '1'; set.onclick = () => { location.hash = '#/settings'; }; }
  if (acct && !acct.dataset.wired) { acct.dataset.wired = '1'; acct.onclick = () => { location.hash = '#/account'; }; }
  if (srv) srv.classList.toggle('on', currentScreen === 'servers');
  if (set) set.classList.toggle('on', currentScreen === 'settings');
  if (acct) acct.classList.toggle('on', currentScreen === 'account');
}

/* ---------- toggles: canonical keys only ---------- */
/* Returns {key} for a bound toggle, {custom:'lanAuth'} for the derived
 * LAN-auth toggle, {disabled: reason} for an honest dead-end, or null
 * when the row is handled elsewhere. A toggle is LIVE only when a real
 * consumer reads its key: profiles.js buildXrayConfig's opts, a
 * controller gate, a main-process side effect, or boot behaviour in
 * this file. Everything else is disabled-with-reason — never a
 * write-only switch (owner rule, UI-S-B1 task 3).
 * ctx = { engineSection: bool, engine: <selected engine id> } for
 * rows inside the Settings .engine-section card. */
function engineToggleBinding(l, engine) {
  if (engine === 'v2ray') {
    if (/^sniffing$/.test(l)) return { key: 'sniffing' };
    if (/udp relay/.test(l)) return { disabled: 'The Xray SOCKS inbound always relays UDP in this build (buildXrayConfig sets udp:true) — no setting consumes a UDP-relay switch.' };
    if (/sniff (http|tls|quic)/.test(l)) return { disabled: 'Per-protocol sniffing is not configurable: buildXrayConfig sniffs http+tls whenever sniffing is on, and QUIC sniffing is always off.' };
    if (/block quic/.test(l)) return { disabled: 'No QUIC-blocking rule is emitted by the Xray config builder in this build.' };
  }
  if (engine === 'lantern' && /smart routing/.test(l)) {
    return { disabled: 'Smart routing is not in the host Lantern API allow-list yet.' };
  }
  if (engine === 'urnetwork' && /providing/.test(l)) {
    return { disabled: 'Providing is hard-pinned OFF — this device never becomes an exit for strangers.', forceOff: true };
  }
  // BUILD 2055 (WS3): the kill switch is wired — the driver at
  // the top of this file consumes settings.killSwitch (arm on a
  // covered Connected stamp, disarm on user disconnect / toggle
  // off). Coverage is V2Ray + Mozilla only, named in the row copy.
  if (/kill switch/.test(l)) return { key: 'killSwitch' };
  return { disabled: 'No behaviour is bound to this switch for ' + (ENGINE_LABEL[engine] || 'this engine') + ' in this build.' };
}
function toggleBinding(label, ctx) {
  const l = label.toLowerCase();
  if (ctx && ctx.engineSection) return engineToggleBinding(l, ctx.engine);
  if (currentScreen === 'lantern' && /smart routing/.test(l)) {
    return { disabled: 'Smart routing is not in the host Lantern API allow-list yet.' };
  }
  if (currentScreen === 'urnetwork' && /providing/.test(l)) {
    return { disabled: 'Providing is hard-pinned OFF — this device never becomes an exit for strangers.', forceOff: true };
  }
  if (/start on boot/.test(l)) return { key: 'startOnBoot' };
  if (/close to tray/.test(l)) return { key: 'closeToTray' };
  // Smart routing has NO consumer anywhere in the Windows shell
  // or service (audit W11): an honest disabled-with-reason row,
  // not a live write-only toggle. (The Lantern page's smart
  // routing row is handled above with its own allow-list reason.)
  // BUILD 2055 (WS3): the kill switch DOES have a consumer now —
  // the driver at the top of this file reads settings.killSwitch
  // and arms/disarms the service's persistent rules by user
  // intent, so this row is a live toggle on the canonical key.
  if (/kill switch/.test(l)) return { key: 'killSwitch' };
  if (/smart routing/.test(l)) return { disabled: 'Smart routing is not wired on Windows yet — nothing in the app consumes it.' };
  if (/daily problem report/.test(l)) return { key: 'dailyProblemReport' };
  if (/fakedns/.test(l)) return { key: 'fakeDns' };
  if (/sniffing/.test(l)) return { key: 'sniffing' };
  if (/connected but blocked/.test(l)) return { key: 'connectedButBlocked' };
  if (/share on lan/.test(l)) return { key: 'lanSharing' };
  if (/require username and password/.test(l)) return { custom: 'lanAuth' };
  if (/connect on startup|auto-connect/.test(l)) return { key: 'autoConnect' };
  if (/auto-update/.test(l)) return { disabled: 'Updates are checked manually in this build — the updater has no background auto-update.' };
  if (/speed in notification/.test(l)) return { disabled: 'The tray tooltip shows the protection state only; live speed is not measured on Windows yet.' };
  if (/notification actions/.test(l)) return { disabled: 'Windows notifications are not part of this shell yet.' };
  // BUILD 2048 (G2 reason-truth): account sign-in DOES exist in this
  // shell since 2048E (the Mozilla in-app flow, with its own paste-the-
  // success-address fallback on the Mozilla page) — the old reason
  // ("no account sign-in in the shell yet") was STALE. The true claim
  // is narrower: no consumer reads a browser-fallback setting.
  if (/browser sign-in fallback/.test(l)) return { disabled: 'No browser-fallback setting is consumed in this build — Mozilla sign-in runs in the app\u2019s own sign-in view, with a paste-the-success-address fallback on the Mozilla page.' };
  // BUILD 2048 (G2 label-truth): the Advanced card's "Auto-reconnect"
  // row promises reconnect-after-a-drop; the only consumer of the
  // autoConnect key is boot (Connect on startup). Never bind this
  // label to that key — the drop-reconnect it names does not exist,
  // exactly as its Reconnect delay / attempts neighbours state.
  if (/^auto-reconnect/.test(l)) return { disabled: 'Auto-reconnect after a drop is not implemented on Windows yet — the live switch is Connect on startup, which connects only when Ember opens.' };
  // BUILD 2048 (G2 reason-truth): sing-box fragmentation is not a
  // generic unknown — buildSingboxConfig emits no fragmentation
  // option at all and no Settings key is consumed for it.
  if (/fragmentation \(sing-box\)/.test(l)) return { disabled: 'Fragmentation is not emitted by the sing-box config builder in this build (buildSingboxConfig has no fragmentation option) — no setting consumes this switch.' };
  // BUILD 2048 (G2 reason-truth): the uTLS fingerprint IS real, but
  // it is fixed per profile (the profile's fp, default chrome, in
  // profiles.js) — nothing rotates it per session from a switch.
  if (/rotate tls fingerprint/.test(l)) return { disabled: 'No fingerprint rotation is consumed in this build — the uTLS fingerprint is fixed per profile in profiles.js (the profile\u2019s fp, default chrome) and does not rotate per session.' };
  if (/session data budget/.test(l)) return { custom: 'sessionBudget' };
  if (/byedpi desync hop/.test(l)) return { key: 'byedpiHop' };
  if (/block ads/.test(l)) return { disabled: 'No ad/tracker blocklist is consumed by the Xray config builder in this build.' };
  if (/disable dns cache/.test(l)) return { disabled: 'Xray DNS cache control is not exposed by the config builder in this build.' };
  if (/dns fallback/.test(l)) return { disabled: 'No separate fallback switch is consumed: the builder already appends Local DNS as the additional resolver.' };
  if (/dedicated browser port/.test(l)) return { disabled: 'The Xray builder emits a single SOCKS inbound in this build — no separate browser port exists.' };
  if (/require a login on this device/.test(l)) return { disabled: 'Loopback SOCKS auth is not emitted by the config builder in this build.' };
  if (/update on launch|refresh subscriptions when ember opens/.test(l)) return { key: 'subscriptionAutoUpdate' };
  if (/smart groups/.test(l)) return { disabled: 'Smart groups are not implemented on Windows yet.' };
  return { disabled: 'No behaviour is bound to this switch in this build.' };
}
/* The LAN-auth toggle is DERIVED state, not a settings key: auth is
 * on exactly when a LAN username is set AND the vault holds the LAN
 * password ('lanAuthPass'). Turning it off clears both. */
async function wireLanAuthToggle(tgl) {
  const hasPass = await window.ember.secrets.has('lanAuthPass').catch(() => false);
  const on = !!(settingGet('lanAuthUser') && hasPass);
  tgl.classList.toggle('on', on);
  tgl.style.cursor = 'pointer';
  tgl.onclick = async () => {
    try {
      if (tgl.classList.contains('on')) {
        await window.ember.secrets.set('lanAuthPass', '');
        await persistSetting('lanAuthUser', '');
        tgl.classList.remove('on');
        showSvcNote('LAN proxy auth off — username and password cleared.');
        render();
      } else {
        const user = await emberPrompt('LAN proxy username:', settingGet('lanAuthUser') || '');
        if (!user || !user.trim()) return;
        const pass = await emberPrompt('LAN proxy password (stored in the encrypted vault):', '', 'password');
        if (!pass) return;
        await persistSetting('lanAuthUser', user.trim());
        await window.ember.secrets.set('lanAuthPass', pass);
        tgl.classList.add('on');
        showSvcNote('LAN proxy auth on — applies on the next V2Ray connect.');
        render();
      }
    } catch (e) { showSvcError(e); }
  };
}
/* Session data budget (UI-S-B2 task 2): the toggle is backed by
 * settings.sessionBudgetMb — ON means a budget > 0 is set (prompt
 * for MB when turning on); OFF zeroes it. The traffic loop in
 * onTrafficDelta disconnects + notes when a session passes it. */
function wireSessionBudgetToggle(tgl) {
  const on = Number(settingGet('sessionBudgetMb') || 0) > 0;
  tgl.classList.toggle('on', on);
  tgl.style.cursor = 'pointer';
  tgl.onclick = async () => {
    try {
      if (tgl.classList.contains('on')) {
        await persistSetting('sessionBudgetMb', 0);
        tgl.classList.remove('on');
        showSvcNote('Session data budget off.');
      } else {
        const v = await emberPrompt('Session data budget in MB (disconnects the V2Ray session when passed):',
          String(settingGet('sessionBudgetMb') || 500));
        if (v == null) return;
        const mb = Math.floor(Number(v));
        if (!Number.isFinite(mb) || mb <= 0) { showSvcError(new Error('Budget must be a positive number of MB.')); return; }
        await persistSetting('sessionBudgetMb', mb);
        tgl.classList.add('on');
        showSvcNote('Session data budget set to ' + mb + ' MB — applies to V2Ray sessions.');
      }
    } catch (e) { showSvcError(e); }
  };
}
/* FIX-ROUND3: a settings .srow is the natural click target, not
 * just its small right-edge control. bindSrowToggleRow makes the
 * WHOLE row act as the toggle: the row handler delegates to the
 * knob's own onclick AT CLICK TIME (custom wirings assign theirs
 * asynchronously, and the launcher-shortcuts row wraps the
 * makeToggle onclick afterwards — both must be picked up), and
 * ignores clicks that originate on the knob itself, whose own
 * handler (plus the stopPropagation in the standard wiring)
 * already fired — one click never toggles twice. Rows carrying
 * their own inner controls (inputs, selects, .fieldbox, chip
 * groups) keep those controls' clicks: no row action is bound,
 * mirroring the settings chevron loop's early-return guard. */
function bindSrowToggleRow(row, tgl) {
  if (!row || !tgl || !row.classList.contains('srow')) return;
  if (row.querySelector('input, select, textarea, .fieldbox, .pchip')) return;
  row.style.cursor = 'pointer';
  row.onclick = e => {
    if (e && e.target && e.target.closest && e.target.closest('.tgl')) return;
    if (tgl.onclick) tgl.onclick(e);
  };
}
/* FIX-ROUND3 companion for val-action rows: bind fn to BOTH the
 * .val control and its whole .srow. The val's own click stops
 * propagation and the row handler ignores val-origin clicks, so
 * one click runs fn exactly once. */
function bindSrowValRow(row, val, fn) {
  if (!row || !val || !row.classList.contains('srow')) return;
  row.style.cursor = 'pointer';
  row.onclick = e => {
    if (e && e.target && e.target.closest && e.target.closest('.val')) return;
    fn(e);
  };
}
function wireToggles() {
  document.querySelectorAll('#app .tgl').forEach(tgl => {
    // Round-1 F5 painting rule: a template-baked 'on' class must
    // NEVER survive a render. Strip first; the binding below then
    // applies the live state (key-bound toggles), the derived state
    // (custom wirings), or off+disabled (disabled-with-reason rows).
    tgl.classList.remove('on');
    const row = tgl.closest('.krow,.srow,.growhead');
    const label = row ? ((row.querySelector('.nm,.t') || {}).textContent || '') : '';
    const inEngineSection = !!(row && row.closest('.engine-section'));
    const b = toggleBinding(label.trim(), { engineSection: inEngineSection, engine: store.selectedEngine || 'mozilla' });
    if (b && b.custom === 'lanAuth') { wireLanAuthToggle(tgl); bindSrowToggleRow(row, tgl); return; }
    if (b && b.custom === 'sessionBudget') { wireSessionBudgetToggle(tgl); bindSrowToggleRow(row, tgl); return; }
    if (!b || b.disabled) {
      disableWithReason(tgl, b ? b.disabled : 'No behaviour is bound to this switch in this build.');
      return;
    }
    tgl.classList.toggle('on', !!settingGet(b.key));
    tgl.style.cursor = 'pointer';
    tgl.onclick = async e => {
      if (e && e.stopPropagation) e.stopPropagation();
      const on = !tgl.classList.contains('on');
      tgl.classList.toggle('on', on);
      await persistSetting(b.key, on);
      // BUILD 2055 (WS3): the kill-switch toggle takes effect at
      // flip time, not just at the next connect — ON arms for a
      // live covered session, OFF disarms (user intent).
      if (b.key === 'killSwitch') await killSwitchOnToggleFlip(on);
    };
    bindSrowToggleRow(row, tgl);
  });
}

/* ---------- chip buttons on engine pages ---------- */
async function pingProfileInto(p, el) {
  if (!p) { showSvcError(new Error('No profile selected to ping.')); return; }
  const old = el.textContent;
  el.textContent = 'Pinging…';
  const r = await window.ember.tcpPing(p.address, p.port, 3000).catch(e => ({ ok: false, error: String(e.message || e) }));
  el.textContent = r.ok ? 'Ping · ' + r.ms + ' ms' : 'Ping · failed';
  if (r.ok) { p.ping = r.ms; await persistProfiles(); }
  setTimeout(() => { el.textContent = old; }, 4000);
}
async function refreshWarpDisplay() {
  const p = CTRLS.warp.profile || store.warpProfile;
  // BUILD 2049 (D3): the endpoint slot paints the persisted
  // dial preference when one is set (it is what the next
  // connect will dial), else the service profile's endpoint.
  const pref = await window.ember.store.get('warpEndpointPref').catch(() => null);
  document.querySelectorAll('#app .krow').forEach(row => {
    const nm = (row.querySelector('.nm') || {}).textContent || '';
    const val = row.querySelector('.val');
    // No profile yet: the endpoint slot paints '—', never a
    // baked endpoint (Round-1 F5).
    if (val && /endpoint/i.test(nm)) val.innerHTML = esc(p ? (pref || p.endpoint || '—') : '—') + ' <span class="chev">›</span>';
  });
  if (currentScreen === 'warp') paintEnginePage();
}
/* BUILD 2053 (WARP W1): the endpoint picker no longer
 * cycles the stale hardcoded trio (which omitted
 * 162.159.198.1:443 — the one endpoint the owner's network
 * provably reaches). The list is drawn from the shared
 * module (electron/wg-scan-candidates.cjs, loaded before
 * controllers.js): probe-verified reachable endpoints first
 * (from the persisted warpProbeResults), then
 * KNOWN_ENDPOINTS. The literal fallback below only stands
 * in when the shared script did not load. */
const WARP_KNOWN_ENDPOINTS = (window.WarpScanCandidates && window.WarpScanCandidates.KNOWN_ENDPOINTS) ||
  ['162.159.198.1:443', 'engage.cloudflareclient.com:2408', '162.159.192.1:2408', '162.159.193.1:2408', '162.159.198.1:2408'];
async function warpEndpointCycleList(p) {
  let verified = [];
  try {
    const rec = await window.ember.store.get('warpProbeResults');
    if (rec && Array.isArray(rec.results)) verified = rec.results.map(r => r && r.endpoint).filter(Boolean);
  } catch { /* no probe record yet */ }
  return [...new Set([p.endpoint, ...verified, ...WARP_KNOWN_ENDPOINTS].filter(Boolean))];
}
async function cycleWarpEndpoint() {
  /* BUILD 2049 (Item 2, D3): the endpoint pick is a persisted
   * DIAL PREFERENCE (warpEndpointPref), applied by
   * WarpProfileEngine to the service-returned profile when the
   * tunnel conf is built. The old shape mutated the shell's
   * cached profile copy — diverging the two identity stores
   * (the service store never learned the pick, and a connect
   * that re-read the service silently lost it). The identity
   * itself always comes from the service now. */
  if (!CTRLS.warp.profile && !store.warpProfile) await CTRLS.warp.register(false);
  const p = CTRLS.warp.profile || store.warpProfile;
  if (!p) throw new Error('No WARP profile yet — register first.');
  const current = (await window.ember.store.get('warpEndpointPref').catch(() => null)) || p.endpoint;
  const list = await warpEndpointCycleList(p);
  const next = list[(list.indexOf(current) + 1) % list.length];
  await window.ember.store.set('warpEndpointPref', next);
  await refreshWarpDisplay();
  showSvcNote('WARP endpoint set to ' + next + ' — applies on the next connect.');
}
/* BUILD 2055 (WS2): the WARP endpoint scan, surfaced on the
 * page — src2's wg_scan_page in this shell's idiom (the
 * Mozilla locations panel's shape): a user-invokable scan
 * over the full sampled candidate pool via the EXISTING
 * host probe (CTRLS.warp.scanWarpEndpoints — no connect),
 * the verified winners listed winner-first with their
 * handshake ms, read from the SAME warpProbeResults record
 * the connect path writes, and a tap on a listed endpoint
 * sets the dial preference (warpEndpointPref — the key
 * cycleWarpEndpoint writes) for the next connect. Before
 * this build the scan ran only inside connect attempts and
 * its winners were never shown, so the picker's world
 * collapsed to the profile endpoint + the 5 static
 * KNOWN_ENDPOINTS (3 distinct IPs — the owner's report). */
let warpScanning = false;
let warpScanErrorText = '';
/* BUILD 2056 (WS-B, B2/B3): the scan's STATUS line (a
 * completed scan's outcome — zero endpoints answered, or a
 * cancel — is a status, never the red error line) and the
 * live progress ({done, total} from the host's
 * wg.probeProgress events, fed by runWarpEndpointScan). */
let warpScanStatusText = '';
let warpScanProgress = null;
async function setWarpEndpointPref(ep) {
  if (!ep) return;
  await window.ember.store.set('warpEndpointPref', ep);
  await refreshWarpDisplay();
  showSvcNote('WARP endpoint set to ' + ep + ' — applies on the next connect.');
}
async function runWarpEndpointScan() {
  if (warpScanning) return;
  warpScanning = true;
  warpScanErrorText = '';
  warpScanStatusText = '';
  warpScanProgress = null;
  paintWarpEndpoints().catch(() => {});
  try {
    /* BUILD 2056 (WS-B, B3): progress events from the host
     * (wg.probeProgress, routed by controllers'
     * wireServiceEvents to the scan's sink) repaint the
     * panel's progress line as the sweep advances. */
    const outcome = await CTRLS.warp.scanWarpEndpoints({
      onProgress: (done, total) => {
        warpScanProgress = { done, total };
        paintWarpEndpoints().catch(() => {});
      },
    });
    /* BUILD 2056 (WS-B, B2): a completed scan's outcome is a
     * STATUS (zero endpoints answered / cancelled / previous
     * results kept) — painted on the status line, never the
     * red error line. */
    if (outcome && outcome.status) warpScanStatusText = String(outcome.status);
  } catch (e) {
    /* BUILD 2056 (WS-B, B2): the panel NEVER paints a raw
     * e.message. The controller already maps its own errors
     * (and logs the raw text to service.log); this mapping
     * is the panel-side guarantee for anything that reaches
     * here unmapped. */
    warpScanErrorText = (window.EmberControllers && window.EmberControllers.warpScanPlainError)
      ? window.EmberControllers.warpScanPlainError(e)
      : 'The scan could not run. Try again.';
    showSvcError(new Error(warpScanErrorText));
  } finally {
    warpScanning = false;
    warpScanProgress = null;
    paintWarpEndpoints().catch(() => {});
  }
}
/* BUILD 2056 (WS-B, B3): the panel's Cancel control — the
 * host holds the per-scan cancel flag (wg.probeCancel); the
 * in-flight scan settles promptly and its cancelled STATUS
 * paints through runWarpEndpointScan's own settle. A cancel
 * tap with no scan settling is a no-op. */
async function cancelWarpEndpointScan() {
  try { await CTRLS.warp.cancelWarpEndpointScan(); } catch { /* the scan's own settle reports the outcome */ }
}
async function paintWarpEndpoints() {
  if (currentScreen !== 'warp') return;
  const rowsHost = document.querySelector('#app .rows') || document.querySelector('#app .cards');
  if (!rowsHost) return;
  let panel = document.getElementById('warp-endpoints');
  if (!panel) {
    panel = document.createElement('div');
    /* A block panel with its own head row, like the Mozilla
     * locations panel — NOT a .krow (BUILD 2054 F1's lesson:
     * a panel squeezed into a flex row clips its list). */
    panel.className = 'warp-endpoints-panel';
    panel.id = 'warp-endpoints';
    rowsHost.appendChild(panel);
  }
  const p = CTRLS.warp.profile || store.warpProfile;
  let rec = null, pref = null;
  try { rec = await window.ember.store.get('warpProbeResults'); } catch { rec = null; }
  try { pref = await window.ember.store.get('warpEndpointPref'); } catch { pref = null; }
  const results = (rec && Array.isArray(rec.results)) ? rec.results.filter(r => r && r.endpoint) : [];
  const msByEndpoint = new Map(results.map(r => [String(r.endpoint), r.handshakeMs]));
  const list = p ? await warpEndpointCycleList(p) : [...WARP_KNOWN_ENDPOINTS];
  /* The record's age, shown when it is no longer fresh (the
   * connect path's freshness window is 10 minutes). */
  const stale = !!(rec && rec.at && (Date.now() - rec.at) > 10 * 60 * 1000);
  const ageMin = rec && rec.at ? Math.max(1, Math.round((Date.now() - rec.at) / 60000)) : 0;
  let statusLine;
  if (warpScanning) statusLine = warpScanProgress
    ? 'Scanning endpoints… probed ' + warpScanProgress.done + ' of ' + warpScanProgress.total + ' endpoints…'
    : 'Scanning endpoints…';
  /* BUILD 2056 (WS-B, B2): the last scan's STATUS outcome
   * (zero answered / cancelled / previous results kept)
   * outranks the record-derived lines below — it is the
   * freshest truth about the scan itself. */
  else if (warpScanStatusText) statusLine = warpScanStatusText;
  else if (!rec) statusLine = 'No endpoint scan yet — the dial list below is only the registered endpoint and the built-in known fallbacks, none of them verified on this network. Run a scan to find the endpoints that actually answer here.';
  else if (!results.length) statusLine = 'The last scan found no endpoint that answered the handshake — the dial list falls back to the built-in known endpoints below.';
  else statusLine = results.length + ' verified endpoint' + (results.length === 1 ? '' : 's') + ' from the last scan' +
    (stale ? ' — scanned ' + ageMin + ' min ago, so the list may be stale; scan again for a fresh one.' : '.');
  panel.innerHTML = '<div class="warp-endpoints-head"><div class="t"><div class="nm">WARP Endpoints</div>' +
    '<div class="ds">The scan probes sampled Cloudflare WARP endpoints with real WireGuard handshakes using this device\u2019s registered keys. Only endpoints that answer are verified. Tap an endpoint to dial it on the next connect.</div></div>' +
    '<div class="val"><span class="chipbtn o warp-scan-btn" data-ember-wired="1">' + (warpScanning ? 'Scanning\u2026' : (rec ? 'Scan again' : 'Scan endpoints')) + '</span>' +
    /* BUILD 2056 (WS-B, B3): the Cancel control, painted
     * only while a scan is in flight (Android's page shape). */
    (warpScanning ? '<span class="chipbtn warp-scan-cancel" data-ember-wired="1">Cancel</span>' : '') + '</div></div>' +
    '<div class="warp-scan-status">' + esc(statusLine) + '</div>' +
    '<div class="warp-scan-error"' + (warpScanErrorText ? '' : ' style="display:none"') + '>' + esc(warpScanErrorText) + '</div>' +
    '<div class="warp-endpoint-rows">' +
    list.map(ep => {
      const ms = msByEndpoint.get(ep);
      const bits = [];
      if (ms !== undefined) bits.push('handshake ' + ms + ' ms · verified by scan');
      else if (p && ep === p.endpoint) bits.push('registered endpoint — not verified by a scan');
      else bits.push('built-in fallback — not verified by a scan');
      if (pref && ep === pref) bits.push('your pick for the next connect');
      return '<div class="krow warp-endpoint-row" data-endpoint="' + esc(ep) + '">' +
        '<div class="t"><div class="nm">' + esc(ep) + '</div>' +
        '<div class="ds">' + esc(bits.join(' · ')) + '</div></div>' +
        '<div class="val">' + (pref && ep === pref ? 'Dial next' : 'Use') + ' <span class="chev">›</span></div></div>';
    }).join('') + '</div>';
  const scanBtn = panel.querySelector('.warp-scan-btn');
  if (scanBtn) scanBtn.onclick = () => { runWarpEndpointScan(); };
  const cancelBtn = panel.querySelector('.warp-scan-cancel');
  if (cancelBtn) cancelBtn.onclick = () => { cancelWarpEndpointScan(); };
  panel.querySelectorAll('.warp-endpoint-row').forEach(row => {
    row.style.cursor = 'pointer';
    row.onclick = async () => {
      try { await setWarpEndpointPref(row.dataset.endpoint || ''); }
      catch (e) { showSvcError(e); }
    };
  });
}
async function cycleLanternServer(valEl) {
  const servers = await CTRLS.lantern.servers();
  const list = Array.isArray(servers) ? servers : (servers && (servers.servers || servers.data)) || [];
  if (!list.length) throw new Error('The Lantern daemon returned no servers.');
  const sel = await CTRLS.lantern.selected().catch(() => null);
  const curId = sel && (sel.id || sel.serverId);
  const idx = list.findIndex(s => (s.id || s.serverId) === curId);
  const next = list[(idx + 1) % list.length];
  await CTRLS.lantern.call('POST', '/server/selected', { id: next.id || next.serverId });
  if (valEl) valEl.innerHTML = esc(next.name || next.id || 'Selected') + ' <span class="chev">›</span>';
}
function wireChipbtns() {
  document.querySelectorAll('#app .chipbtn').forEach(btn => {
    if (btn.dataset.action) return; // update handled elsewhere
    /* BUILD 2054 (F1): a chip its painter already bound carries
     * data-ember-wired — the sweep must NEVER claim it. The
     * pre-2054 sweep re-ran from the 2 s Mozilla status poll
     * and its Mozilla catch-all stubbed the locations panel's
     * Ping all (and the sign-in Verify chip) within one tick
     * of their paint: live for ≤2 s, then dead with a "not
     * wired" tooltip, and zero ping calls ever reached the
     * core (the owner's 2053 session). Painter-owned chips are
     * skipped here, unconditionally. */
    if (btn.dataset.emberWired) return;
    const label = btn.textContent.trim();
    const go = fn => { btn.style.cursor = 'pointer'; btn.onclick = () => { Promise.resolve().then(fn).catch(e => showSvcError(e)); }; };
    if (currentScreen === 'warp' && /^register$/i.test(label)) {
      go(async () => { await CTRLS.warp.register(true); await refreshWarpDisplay(); showSvcNote('WARP identity registered with Cloudflare.'); });
    } else if (currentScreen === 'warp' && /^endpoint$/i.test(label)) {
      go(cycleWarpEndpoint);
    } else if (currentScreen === 'v2ray' && /open in servers/i.test(label)) {
      go(() => { location.hash = '#/servers'; });
    } else if (currentScreen === 'v2ray' && /^ping$/i.test(label)) {
      go(() => pingProfileInto(selectedProfileFor('v2ray'), btn));
    } else if (currentScreen === 'wireguard' && /import \.conf/i.test(label)) {
      go(() => pickImportFile());
    } else if (currentScreen === 'wireguard' && /all tunnels/i.test(label)) {
      go(() => { location.hash = '#/servers'; });
    } else if (currentScreen === 'openvpn' && /import profile/i.test(label)) {
      go(() => pickImportFile());
    } else if (currentScreen === 'openvpn' && /ovpn:\/\/ link/i.test(label)) {
      go(async () => {
        const text = await emberPrompt('Paste the OpenVPN profile text (.ovpn contents):');
        if (!text) return;
        const p = EP.parseOvpn(text, 'pasted.ovpn');
        p.configPath = '';
        await addProfiles([p]);
        showSvcNote('OpenVPN profile imported — on connect, its config text is written to a file for the OpenVPN core (BUILD 2047).');
      });
    } else if ((currentScreen === 'emberwarp' || currentScreen === 'masque') && /^(emberwarp|masque)$/i.test(label)) {
      go(() => { location.hash = '#/' + label.toLowerCase(); });
    } else if (currentScreen === 'urnetwork' && /best available/i.test(label)) {
      go(() => toggleConnect('urnetwork'));
    } else if (currentScreen === 'mozilla' && /prepare/i.test(label)) {
      go(async () => { await mozillaAction(mozillaPrepare)(); render(); });
    } else if (currentScreen === 'mozilla' && /sign in/i.test(label)) {
      go(mozillaAction(mozillaSignIn));
    } else if (currentScreen === 'mozilla' && /sign out/i.test(label)) {
      go(mozillaAction(mozillaSignOut));
    } else if (currentScreen === 'mozilla') {
      /* BUILD 2054 (F1): NO catch-all disable on the Mozilla
       * page. Every Mozilla chip is either label-matched above
       * or painter-bound (data-ember-wired, skipped at the top);
       * an unmatched chip is left exactly as its painter left
       * it — the pre-2054 catch-all is what killed Ping all. */
    } else if (currentScreen === 'lantern') {
      disableWithReason(btn, 'Private servers are not in the host Lantern API allow-list yet.');
    } else if (currentScreen === 'psiphon') {
      disableWithReason(btn, 'Psiphon region / server-entry controls are not wired to the core in this build.');
    } else if (currentScreen === 'urnetwork' && /pick country/i.test(label)) {
      go(() => { const el = document.getElementById('ur-countries-row'); if (el) el.scrollIntoView({ block: 'center' }); });
    } else {
      disableWithReason(btn, 'No action is bound to this button in this build.');
    }
  });
}

/* ---------- chevron rows (.krow .val) on engine pages ---------- */
function wireKrows() {
  if (currentScreen === 'settings' || currentScreen === 'servers' || currentScreen === 'account' || currentScreen === 'logs') return;
  document.querySelectorAll('#app .krow').forEach(row => {
    /* BUILD 2054 (F1): the Mozilla locations panel's rows are
     * painter-bound (row click = pick, per-row Ping chip) —
     * the generic row wiring must never claim or stub them. */
    if (row.closest && row.closest('#mozilla-locations')) return;
    /* BUILD 2055 (WS2): the WARP endpoints panel's rows are
     * painter-bound (row click = set the dial preference) —
     * the generic row wiring must never claim or stub them. */
    if (row.closest && row.closest('#warp-endpoints')) return;
    const nm = ((row.querySelector('.nm') || {}).textContent || '').trim();
    const val = row.querySelector('.val');
    if (!val || val.querySelector('.tgl')) return; // toggle rows handled by wireToggles
    if (val.dataset && val.dataset.emberWired) return; // painter-owned value
    const go = fn => { val.style.cursor = 'pointer'; row.style.cursor = 'pointer'; row.onclick = () => { Promise.resolve().then(fn).catch(e => showSvcError(e)); }; };
    // BUILD 2044 (owner acceptance bar): a row whose value is
    // pure INFORMATION (a bundled core, a config-owned DNS) is
    // not a control — strip the chevron affordance and present
    // the value as plain text rather than a dimmed pseudo-button.
    const info = () => { const c = val.querySelector('.chev'); if (c) c.remove(); val.style.cursor = 'default'; row.style.cursor = 'default'; };
    if (currentScreen === 'warp' && /endpoint/i.test(nm)) go(cycleWarpEndpoint);
    else if (currentScreen === 'lantern' && /server selection/i.test(nm)) go(() => cycleLanternServer(val));
    else if (currentScreen === 'v2ray' && /subscriptions/i.test(nm)) go(() => { location.hash = '#/servers'; });
    else if (currentScreen === 'v2ray' && /(routing|dns)/i.test(nm)) go(() => { location.hash = '#/settings'; });
    else if (currentScreen === 'openvpn' && /import/i.test(nm)) go(() => pickImportFile());
    else if (currentScreen === 'urnetwork' && /managed profiles/i.test(nm)) go(() => { location.hash = '#/servers'; });
    else if ((currentScreen === 'emberwarp' || currentScreen === 'masque') && /core pick/i.test(nm)) {
      // Same pick the Settings engine section cycles
      // (settings.emberwarpEngine, read at connect time).
      go(async () => {
        const next = settingGet('emberwarpEngine') === 'aether' ? 'usque' : 'aether';
        await persistSetting('emberwarpEngine', next);
        render();
      });
    }
    else if ((currentScreen === 'emberwarp' || currentScreen === 'masque') && /protocol/i.test(nm)) {
      go(() => { location.hash = currentScreen === 'emberwarp' ? '#/masque' : '#/emberwarp'; });
    }
    else if ((currentScreen === 'emberwarp' || currentScreen === 'masque') && /scan endpoints/i.test(nm)) {
      // BUILD 2052 (W1b): run the src2-shaped endpoint scan now;
      // the note reports the winner + how many candidates the
      // core's prober found reachable.
      go(async () => {
        note('Scanning endpoints…');
        try {
          const scan = await CTRLS.emberwarp.scanEndpoints();
          note(scan && scan.server
            ? ('Best endpoint ' + scan.server + ' — ' + (scan.candidates || 0) + ' reachable candidate(s).')
            : 'Scan finished — no reachable endpoint found.');
        } catch (e) { note(stripTransportText(e && e.message ? e.message : String(e))); }
        render();
      });
    }
    else if ((currentScreen === 'emberwarp' || currentScreen === 'masque') && /scan mode/i.test(nm)) {
      // BUILD 2052 (W1b): cycle the persisted scan mode (src2's
      // set: turbo/balanced/thorough/stealth/ironclad).
      const cur = settingGet('aetherScanMode') || 'turbo';
      val.textContent = cur + ' ›';
      go(async () => {
        const next = AETHER_SCAN_MODES[(AETHER_SCAN_MODES.indexOf(cur) + 1) % AETHER_SCAN_MODES.length];
        await persistSetting('aetherScanMode', next);
        render();
      });
    }
    else if ((currentScreen === 'emberwarp' || currentScreen === 'masque') && /endpoint/i.test(nm)) {
      // BUILD 2052 (W1b): the endpoint row paints the pinned peer,
      // else the last scan's winner; tapping pins/unpins it.
      const pin = settingGet('aetherPeer') || '';
      const last = settingGet('aetherLastScan');
      val.textContent = (pin || (last && last.server) || '—') + ' ›';
      go(async () => {
        if (pin) { await persistSetting('aetherPeer', ''); note('Endpoint pin cleared — the scan winner is dialled.'); }
        else if (last && last.server) { await persistSetting('aetherPeer', last.server); note('Endpoint pinned to ' + last.server + '.'); }
        else note('No scan result yet — run Scan endpoints first.');
        render();
      });
    }
    else if (/core/i.test(nm)) info();
    else if (currentScreen === 'mozilla' && /guardian pass/i.test(nm)) {
      // Live Guardian status from the core dashboard API (task 1).
      val.textContent = 'Check ›';
      go(async () => {
        val.textContent = 'Checking…';
        try {
          const st = await CTRLS.mozilla.guardianStatus();
          val.textContent = guardianStatusText(st) + ' ›';
        } catch (e) { val.textContent = 'Retry ›'; paintMozillaError(e); showSvcError(e); }
      });
    }
    else if (currentScreen === 'mozilla' && /sign-in/i.test(nm)) {
      go(mozillaAction(mozillaSignIn));
    }
    else if (currentScreen === 'mozilla') {
      /* BUILD 2054 (F1): no catch-all disable on the Mozilla
       * page (see wireChipbtns) — an unmatched Mozilla row is
       * left as painted; the pre-2054 stub here was the krow
       * half of the dead-control mechanism. */
    }
    else if (currentScreen === 'warp' && /mode/i.test(nm)) info();
    else if (currentScreen === 'psiphon') info();
    else if (currentScreen === 'openvpn' && /auth/i.test(nm)) info();
    else if (currentScreen === 'wireguard' && /dns/i.test(nm)) info();
    else if (currentScreen === 'urnetwork') info();
    else if (currentScreen === 'v2ray') info();
    else disableWithReason(val, 'Nothing to configure here in this build.');
  });
}

/* ---------- window controls (frameless titlebar, task 2) ---------- */
let winMaxGlyph = null;
function setMaxGlyph(maxed) {
  const b = document.getElementById('win-max');
  if (!b) return;
  if (winMaxGlyph === null) winMaxGlyph = b.innerHTML;
  b.innerHTML = maxed
    ? '<svg width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="3" y="1.5" width="6.5" height="6.5"/><path d="M8 3.5v6H1.5v-6"/></svg>'
    : winMaxGlyph;
  b.title = maxed ? 'Restore' : 'Maximize';
}
function wireWindowControls() {
  const min = document.getElementById('win-min');
  const max = document.getElementById('win-max');
  const close = document.getElementById('win-close');
  if (min) min.onclick = () => { if (window.ember.minimize) window.ember.minimize().catch(() => {}); };
  if (close) close.onclick = () => { if (window.ember.closeWindow) window.ember.closeWindow().catch(() => {}); };
  if (max) max.onclick = () => {
    if (!window.ember.maximizeToggle) return;
    // FIX-ADV L5: the glyph is written ONLY by the
    // 'win:maximized' event push (see boot's onMaximizedChange
    // wiring) — the toggle's invoke result must not also write
    // it: two writers race, and a stale result landing after
    // the event paints the wrong glyph.
    window.ember.maximizeToggle().catch(() => {});
  };
}

/* ---------- settings helpers ---------- */
function cardTitleOf(el) {
  const c = el.classList && el.classList.contains('setcard') ? el : (el.closest ? el.closest('.setcard') : null);
  if (!c) return '';
  const hd = c.querySelector('.hd .micro-o');
  return hd ? hd.textContent.trim() : '';
}
function rowLabelOf(row) { return ((row.querySelector('.t') || {}).textContent || '').trim(); }
function findCard(title) {
  return [...document.querySelectorAll('#app .setcard')].find(c => cardTitleOf(c) === title) || null;
}
let pendingCardScroll = null;
function scrollToCard(title) {
  const card = [...document.querySelectorAll('#app .setcard')]
    .find(c => cardTitleOf(c).toLowerCase() === String(title).toLowerCase());
  if (card) card.scrollIntoView({ block: 'start' });
}
function gotoSettingsCard(title) {
  pendingCardScroll = title;
  if (currentScreen === 'settings') { pendingCardScroll = null; scrollToCard(title); }
  else location.hash = '#/settings';
}
/* Replace a static .fieldbox div with a real input bound by label. */
function bindFieldbox(fb, get, set) {
  const input = document.createElement('input');
  input.className = 'fieldbox ember-input';
  input.value = get();
  input.spellcheck = false;
  fb.replaceWith(input);
  input.onchange = async () => { await set(input.value.trim()); };
  return input;
}
function fieldboxInput(labelRe) {
  return [...document.querySelectorAll('#app input.fieldbox')]
    .find(i => { const r = i.closest('.srow'); return r && labelRe.test(rowLabelOf(r)); }) || null;
}
/* Turn a .val span into a live toggle bound to a settings key.
 * Used where UI-T shipped a chevron row for what is really a switch
 * (RegionHop enable, DPI Lab enable). Re-renders after the flip so
 * dependent rows refresh their live/disabled state. */
function makeToggle(valEl, key) {
  const t = document.createElement('span');
  t.className = 'tgl' + (settingGet(key) ? ' on' : '');
  t.style.cursor = 'pointer';
  // FIX-ROUND3: capture the settings row BEFORE replaceWith
  // detaches valEl, then give the whole row the toggle's behaviour
  // (covers the launcher-shortcuts, quarantine, RegionHop-enable
  // and DPI-Lab-enable rows). The row handler delegates to
  // t.onclick at click time, so a later wrap of t.onclick (the
  // launcher row's applyShortcut follow-up) is honoured.
  const srow = valEl.closest ? valEl.closest('.srow') : null;
  valEl.replaceWith(t);
  t.onclick = async e => {
    if (e && e.stopPropagation) e.stopPropagation();
    const on = !t.classList.contains('on');
    t.classList.toggle('on', on);
    await persistSetting(key, on);
    render();
  };
  bindSrowToggleRow(srow, t);
  return t;
}
/* Ping sweep (UI-S-B2 task 4): every profile gains lastPingMs +
 * failStreak bookkeeping (normalizeProfile fields). A success
 * resets the streak. When settings.sweepAutoCut is on and a
 * profile's failStreak reaches settings.sweepThreshold, the
 * profile is QUARANTINED — excluded from connect attempts, badged
 * on the Servers page, restorable from its kebab menu. Profiles
 * are never deleted by a sweep. */
async function pingAllProfiles() {
  const autoCut = settingGet('sweepAutoCut') === true;
  const threshold = Math.max(1, Number(settingGet('sweepThreshold') || 3));
  let cut = 0;
  for (const p of store.profiles || []) {
    EP.normalizeProfile(p);
    if (p.lastPingMs === undefined) { p.lastPingMs = null; p.failStreak = 0; p.quarantined = false; }
    const r = await window.ember.tcpPing(p.address, p.port, 3000).catch(() => ({ ok: false }));
    p.ping = r.ok ? r.ms : null;
    p.lastPingMs = r.ok ? r.ms : null;
    if (r.ok) p.failStreak = 0;
    else {
      p.failStreak = (p.failStreak || 0) + 1;
      if (autoCut && !p.quarantined && p.failStreak >= threshold) { p.quarantined = true; cut++; }
    }
  }
  await persistProfiles();
  if (cut) showSvcNote(cut + ' config(s) quarantined by the ping sweep (fail streak ≥ ' + threshold + ') — restore them from the Servers page.');
}

/* ---------- per-engine Settings section (task 4) ----------
 * The .engine-section card's rows follow store.selectedEngine.
 * Every row is either bound to a real consumer (the same bindings
 * the engine pages use) or disabled-with-reason. No fiction. */
const ENGINE_SECTION_ROWS = {
  v2ray: [
    { t: 'UDP relay', d: 'Relay UDP through the selected server', type: 'tgl' },
    { t: 'Sniffing', d: 'http / tls · QUIC sniffing off', type: 'tgl' },
    { t: 'Sniff HTTP', d: 'Sniff HTTP host headers', type: 'tgl' },
    { t: 'Sniff TLS', d: 'Sniff TLS SNI', type: 'tgl' },
    { t: 'Sniff QUIC', d: 'Sniff QUIC — off by default', type: 'tgl' },
    { t: 'Block QUIC', d: 'Block all UDP/443 so apps fall back to TCP', type: 'tgl' },
    { t: 'Tunnel bridge', d: 'Hev (default) or legacy tunlink — the 2155 A/B switch', type: 'val', val: 'Hev ›', act: 'dis', reason: 'The Windows TUN is owned by the Ember host (ember-tun-bridge); the Android Hev/tunlink A/B switch does not exist on Windows.' },
  ],
  mozilla: [
    { t: 'Core', d: 'Bundled Mozilla core (firefox-vpn-core)', type: 'val', val: 'Bundled', act: 'info' },
    { t: 'Guardian pass', d: 'Guardian pass status from the running core (dashboard API)', type: 'val', val: 'Check ›', act: 'guardianStatus' },
    { t: 'Prepare / pass refresh', d: 'Fetch a fresh Guardian pass before it expires (core dashboard API)', type: 'val', val: 'Prepare ›', act: 'mozillaPrepare' },
    { t: 'Sign-in & account', d: 'Sign in on Mozilla\u2019s own page; the app verifies it and loads locations in-app (no dashboard)', type: 'val', val: 'Sign in ›', act: 'mozillaSignIn' },
    { t: 'Core web dashboard', d: 'Diagnostics only \u2014 the core\u2019s own web panel; sign-in and locations live in the app', type: 'val', val: 'Open \u203a', act: 'mozillaDashboard' },
  ],
  lantern: [
    { t: 'Smart routing', d: 'Route only some traffic via the private server', type: 'tgl' },
    { t: 'Server selection', d: 'Which Lantern server carries the session — cycles the daemon list', type: 'val', val: 'Cycle ›', act: 'lanternServer' },
    { t: 'Private servers', d: 'Your own Lantern server', type: 'val', val: '›', act: 'dis', reason: 'Private servers are not in the host Lantern API allow-list yet.' },
  ],
  wireguard: [
    { t: 'Selected tunnel', d: 'The WireGuard profile used on connect', type: 'val', val: 'Servers ›', act: 'servers' },
    { t: 'DNS', d: 'Resolver for the tunnel', type: 'val', val: 'From config ›', act: 'dis', reason: 'DNS is taken from the tunnel config.' },
    { t: 'Kill switch', d: KILLSWITCH_COPY, type: 'tgl' },
  ],
  warp: [
    { t: 'Endpoint', d: 'Cloudflare endpoint for the WARP tunnel', type: 'val', val: 'Cycle ›', act: 'warpEndpoint' },
    { t: 'Scan endpoints', d: 'Probe the sampled WARP endpoints with real handshakes; the verified winners list on this page', type: 'val', val: 'Scan ›', act: 'warpScan' },
    { t: 'Register', d: 'Mint a fresh WARP identity with Cloudflare', type: 'val', val: 'Register ›', act: 'warpRegister' },
    { t: 'Mode', d: 'Plain WARP only on Windows', type: 'val', val: 'WARP ›', act: 'dis', reason: 'Only plain WARP exists on Windows; the other modes live in Android Settings.' },
  ],
  psiphon: [
    { t: 'Region', d: 'Egress region', type: 'val', val: 'Auto ›', act: 'dis', reason: 'Psiphon picks its region and egress itself; nothing to configure here.' },
    { t: 'Egress', d: 'Server entry selection', type: 'val', val: 'Auto ›', act: 'dis', reason: 'Psiphon picks its region and egress itself; nothing to configure here.' },
  ],
  openvpn: [
    { t: 'Import profile', d: 'Import a .ovpn file', type: 'val', val: 'Import ›', act: 'ovpnImport' },
    { t: 'Auth', d: 'Username / password for the selected profile', type: 'val', val: '›', act: 'dis', reason: 'OpenVPN credential entry is not part of this build; auth requests surface in the engine state.' },
  ],
  emberwarp: [
    { t: 'Core pick', d: 'aether (default) or usque (alternate) — read at connect time', type: 'val', val: '', act: 'corePick' },
    { t: 'Protocol', d: 'EmberWarp and MASQUE are the two sides of one engine', type: 'val', val: 'MASQUE ›', act: 'protoSwap' },
    { t: 'Kill switch', d: KILLSWITCH_COPY, type: 'tgl' },
  ],
  masque: [
    { t: 'Core pick', d: 'aether (default) or usque (alternate) — read at connect time', type: 'val', val: '', act: 'corePick' },
    { t: 'Protocol', d: 'EmberWarp and MASQUE are the two sides of one engine', type: 'val', val: 'EmberWarp ›', act: 'protoSwap' },
    { t: 'Kill switch', d: KILLSWITCH_COPY, type: 'tgl' },
  ],
  urnetwork: [
    { t: 'Providing', d: 'Never become an exit node for strangers', type: 'tgl' },
    { t: 'Managed profiles', d: 'URnetwork proxies live with the other configs', type: 'val', val: 'Servers ›', act: 'servers' },
    { t: 'Accounts', d: 'API keys, stored only in the encrypted vault', type: 'val', val: 'Open ›', act: 'urPage' },
  ],
};
function buildEngineSection() {
  const sec = document.querySelector('#app .engine-section');
  if (!sec) return;
  const eng = store.selectedEngine || 'mozilla';
  const sub = document.querySelector('#app .hero .sub b');
  if (sub) sub.textContent = ENGINE_LABEL[eng] || eng;
  const rows = ENGINE_SECTION_ROWS[eng];
  if (!rows) return;
  sec.innerHTML = '<div class="hd"><span class="micro-o">Engine section · ' + esc(ENGINE_LABEL[eng] || eng) + '</span></div>' +
    rows.map(r => '<div class="srow"><div><div class="t">' + esc(r.t) + '</div><div class="d">' + esc(r.d) + '</div></div>' +
      (r.type === 'tgl'
        ? '<span class="tgl"></span>'
        : '<span class="val" data-act="' + esc(r.act || '') + '"' + (r.reason ? ' data-reason="' + esc(r.reason) + '"' : '') + '>' + esc(r.val || '›') + '</span>') +
      '</div>').join('');
}
/* Mozilla Guardian helpers (UI-S-B2 task 1): status + prepare go
 * through controllers.mozilla → the core dashboard API. Every
 * failure state is shown honestly: core not running, the 401
 * dashboard-login caveat, or the API's own error text. */
function guardianStatusText(st) {
  if (!st) return 'No status from the core.';
  const parts = [];
  if (st.pass_expires_at) parts.push('pass expires ' + new Date(st.pass_expires_at * 1000).toLocaleString());
  else parts.push('no stored pass');
  const acct = st.active_account && (st.active_account.email || st.active_account.name);
  if (acct) parts.push('account ' + acct);
  const phase = st.state && (st.state.phase || st.state.code);
  if (phase) parts.push('proxy ' + phase);
  const pass = st.proxy && st.proxy.pass;
  if (pass && typeof pass === 'object') {
    const usage = pass.usage || pass.requests || pass.count;
    if (usage !== undefined) parts.push('Guardian usage ' + usage);
  }
  return parts.join(' · ');
}
async function refreshGuardianRow(val, row) {
  const dEl = row ? row.querySelector('.d') : null;
  try {
    const st = await CTRLS.mozilla.guardianStatus();
    if (dEl) dEl.textContent = guardianStatusText(st);
    if (val) val.textContent = 'Refresh ›';
    return st;
  } catch (e) {
    if (dEl) dEl.textContent = e.message;
    if (val) val.textContent = 'Retry ›';
    return null;
  }
}
/* Mozilla sign-in (BUILD 2048E — owner spec 2026-11-30): the
 * core's dashboard web panel is NOT the sign-in surface. The
 * flow is the first Windows app's (the old Flutter host): the
 * app asks the core for a sign-in link (POST /api/signin
 * {browser:true} — the FxA authorize URL on Mozilla's OWN site),
 * opens it in the system browser, and the APP verifies the
 * sign-in itself by polling GET /api/signin/{id} at the old
 * host's 1 s cadence until the core reports it done; then the
 * server list loads in-app (paintMozillaLocations). A system
 * browser cannot hand the OAuth code back on its own, so when
 * Mozilla's page finishes, the user pastes its final address
 * into the verify box the flow paints on this page; the app
 * parses it (parseMozillaSignInRedirect — the old host's
 * WebView intercept, by hand) and answers the core through
 * POST /api/signin/{id}/browser. Failures paint the core's own
 * words (paintMozillaError), never a generic panel error.
 * The dashboard session link survives ONLY as mozillaDashboard
 * Link below — the diagnostics affordance the old host also
 * exposed as its Settings "Web dashboard" row. */
/* BUILD 2047 (item 10): Mozilla failures must be visible ON
 * the Mozilla page, not only in the transient service bar — the
 * core's own error text is painted verbatim into the account
 * card (created on demand; render() rebuilds the page, so a
 * later successful paint replaces it). mozillaAction wraps an
 * action so any failure is painted AND rethrown (the caller's
 * existing showSvcError path still runs). */
function paintMozillaError(err) {
  const card = cardByHead(document, /account/i);
  if (!card) return;
  let el = card.querySelector('.mozilla-error');
  if (!el) {
    el = document.createElement('div');
    el.className = 'line mozilla-error';
    card.appendChild(el);
  }
  el.textContent = 'Mozilla core error: ' + (err && err.message ? err.message : String(err));
}
function mozillaAction(fn) {
  return async () => {
    try { return await fn(); }
    catch (e) { paintMozillaError(e); throw e; }
  };
}
/* BUILD 2048J (H3): the page's sign-in is single-flight — a
 * second tap joins the in-flight flow instead of starting a
 * second core session. The session id is NOT kept here at all:
 * it is per-flow controller state (CTRLS.mozilla.activeSignInId()),
 * so the paste hand-back below can only ever answer the live
 * flow's own session, never a settled or foreign one. */
let mozillaSignInFlight = null;
let mozillaSignInUsesView = false;
async function mozillaSignIn() {
  if (mozillaSignInFlight) return mozillaSignInFlight;
  const p = (async () => {
    const st = await CTRLS.mozilla.mozillaSignInFlow({
      // The contract path (G6): Mozilla's page opens in the
      // app-controlled sign-in view; main intercepts the success
      // navigation and the flow hands code+state to the core.
      openSignInView: (typeof window.ember.mozillaSignInView === 'function')
        ? url => window.ember.mozillaSignInView(url) : undefined,
      // Fallback only (no view bridge): system browser + the
      // paste hand-back painted by paintMozillaSignInVerify.
      openExternal: url => window.ember.openExternal(url),
      // Intermediate need_* steps are answered in-app: the core's
      // own message is the prompt; the typed value goes back via
      // POST /api/signin/{id} {value}. BUILD 2048J (H4): a
      // need_captcha step carries the core's captcha image
      // (state.captcha, a data-URL) INTO the prompt — the image
      // is rendered in the dialog itself. A dismissed prompt
      // returns null, which the flow treats as a cancel.
      answerPrompt: async s => {
        const label = (s && (s.message || s.error)) || 'Mozilla asks for a code to continue the sign-in:';
        const v = await emberPrompt(label + (s && s.step === 'need_captcha' ? ' (CAPTCHA — type the characters in the image shown in this prompt.)' : ''), '', undefined, (s && s.captcha) || undefined, { kind: 'signin' });
        return v == null ? null : String(v).trim();
      },
      onState: s => {
        if (s && s.step === 'need_browser') paintMozillaSignInVerify();
      },
    });
    showSvcNote('Mozilla sign-in verified in the app' +
      (st && st.email ? ' — account ' + st.email : '') + '.');
    await paintMozillaAccount();
    await paintMozillaLocations();
    return st;
  })();
  mozillaSignInFlight = p;
  mozillaSignInUsesView = typeof window.ember.mozillaSignInView === 'function';
  /* BUILD 2048 G5 (L4): a flow starting NOW re-evaluates the
   * disabled state of an already-painted paste-verify box —
   * the box may have been painted by an earlier need_browser
   * paint while no view flow was in flight. */
  refreshMozillaVerifyDisabled();
  try { return await p; }
  finally {
    /* BUILD 2048 G5 (N3): the flow has settled — an answer
     * prompt it opened must not outlive it. */
    dismissEmberDialog();
    if (mozillaSignInFlight === p) { mozillaSignInFlight = null; mozillaSignInUsesView = false; }
  }
}
/* BUILD 2048 G5 (L4): re-evaluate the paste-verify box's
 * disabled state against the LIVE flight state (the view owns
 * the session while a view flow is in flight; the box is the
 * hand-back only in the no-view fallback). Safe to call when
 * no box is painted. */
function refreshMozillaVerifyDisabled() {
  const box = document.querySelector('.mozilla-verify');
  if (!box) return;
  const viewFlowInFlight = !!mozillaSignInFlight && mozillaSignInUsesView;
  const input = box.querySelector('.mozilla-verify-input');
  const btn = box.querySelector('.mozilla-verify-btn');
  if (input) input.disabled = viewFlowInFlight;
  if (btn) {
    btn.disabled = viewFlowInFlight;
    btn.style.opacity = viewFlowInFlight ? '0.5' : '';
    btn.style.pointerEvents = viewFlowInFlight ? 'none' : '';
  }
}
/* The verify box (BUILD 2048E): while a sign-in waits at
 * need_browser, Mozilla's own page is open in the system
 * browser and the app is polling the core. A system browser
 * cannot hand the OAuth code back by itself, so when Mozilla's
 * page finishes, its final address (…/oauth/success/…?code=…)
 * is pasted here; the app parses it with
 * parseMozillaSignInRedirect and answers the core through
 * CTRLS.mozilla.signInAnswerBrowser (POST /api/signin/{id}/
 * browser) — the old host's WebView intercept, by hand. The
 * running poll then observes the core's verdict. */
function paintMozillaSignInVerify() {
  const card = cardByHead(document, /account/i);
  if (!card || card.querySelector('.mozilla-verify')) return;
  const box = document.createElement('div');
  box.className = 'line mozilla-verify';
  box.innerHTML = 'Sign in on Mozilla\u2019s page in your browser — this app is checking with the core until it verifies. ' +
    'If Mozilla\u2019s page finishes at an address starting with accounts.firefox.com/oauth/success, paste that address here: ' +
    '<input class="mozilla-verify-input" type="text" placeholder="https://accounts.firefox.com/oauth/success/\u2026" style="width:100%">' +
    '<span class="chipbtn o mozilla-verify-btn" data-ember-wired="1">Verify</span>';
  card.appendChild(box);
  const btn = box.querySelector('.mozilla-verify-btn');
  const input = box.querySelector('.mozilla-verify-input');
  /* BUILD 2048J (L4/H3): while the app-controlled VIEW flow is
   * in flight, the view owns the session — the paste box is
   * disabled so a pasted address cannot cross-answer the view
   * flow's session. (In the no-view fallback the box stays
   * enabled: there it IS the hand-back.) */
  const viewFlowInFlight = !!mozillaSignInFlight && mozillaSignInUsesView;
  if (input && viewFlowInFlight) input.disabled = true;
  if (btn && viewFlowInFlight) { btn.disabled = true; btn.style.opacity = '0.5'; btn.style.pointerEvents = 'none'; }
  if (btn) btn.onclick = async () => {
    /* G5 (L4): the guard reads the LIVE flight state, not the
     * creation-time snapshot above — a flow may have started
     * (or settled) after this box was painted. */
    if (mozillaSignInFlight && mozillaSignInUsesView) return;
    try {
      const parsed = window.EmberControllers.parseMozillaSignInRedirect(input && input.value);
      if (!parsed) throw new Error('That is not Mozilla\u2019s sign-in success address — finish the sign-in on Mozilla\u2019s page and paste the address it lands on.');
      const sessionId = CTRLS.mozilla.activeSignInId();
      if (!sessionId) throw new Error('No sign-in is waiting — tap Sign in first.');
      await CTRLS.mozilla.signInAnswerBrowser(sessionId, parsed);
      /* L4: the pasted address (it carries the OAuth code) is
       * cleared from the DOM after use, and the box locks. */
      if (input) { input.value = ''; input.disabled = true; }
      showSvcNote('Answer sent to the core — the app keeps polling until the core verifies the sign-in.');
    } catch (e) { paintMozillaError(e); showSvcError(e); }
  };
}
/* The in-app Mozilla Locations panel (BUILD 2048E): the
 * server/country list is fetched from the core API and rendered
 * HERE (country -> city/server rows), never in the core's web
 * dashboard. "Ping all" measures through the core API
 * (CTRLS.mozilla.pingLocations — the old host's mechanism) and
 * the rows then stand fastest-first, failed last, each showing
 * its measured ms or the core's failure words. Tapping a row
 * picks that location through the core API
 * (CTRLS.mozilla.setLocation — POST /api/location {country}),
 * exactly as the old host's panel did; the ring's own connect
 * then runs it and earns Connected by its existing proofs. */
/* BUILD 2056 (adversarial round 2, L6): the ping single-flight
 * flag lives at MODULE scope, shared by every
 * paintMozillaLocations painter instance. It used to live in
 * the painter's own closure, so a repaint mid-run (a streamed
 * result, a screen revisit) built a NEW panel closure whose
 * flag read false — a click on the new panel's chip started a
 * SECOND concurrent ping POST, and the old run's finally then
 * cleared the new panel's busy state. One flag for the whole
 * module: any painter's run refuses every painter's chips,
 * and only the run that set it clears it. */
let mozillaPingInFlight = false;
async function paintMozillaLocations() {
  if (currentScreen !== 'mozilla') return;
  const rowsHost = document.querySelector('#app .rows') || document.querySelector('#app .cards');
  if (!rowsHost) return;
  let panel = document.getElementById('mozilla-locations');
  if (!panel) {
    panel = document.createElement('div');
    /* BUILD 2054 (F1): NOT a .krow any more. As a .krow the
     * panel was one flex row whose third child was the whole
     * location list at width:100% — the note was squeezed to
     * a one-word-per-line column and the Ping chip clipped
     * (the owner's 2053 photo). The panel is a block with its
     * own head row; the list takes its own full-width line
     * (app.css .mozilla-locations-panel). */
    panel.className = 'mozilla-locations-panel';
    panel.id = 'mozilla-locations';
    rowsHost.appendChild(panel);
  }
  /* BUILD 2055 (WS1): the whole-ping failure line's text —
   * kept OUTSIDE paintRows so a streamed repaint cannot wipe
   * it; runPing sets it on failure and clears it at the start
   * of the next run. */
  let pingErrorText = '';
  /* BUILD 2055 (W6): per-PANEL single-flight for runPing. The
   * flag lives HERE, in the paintMozillaLocations scope — not
   * inside paintRows, whose closures are rebuilt on every
   * streamed repaint — so a Ping-all run and a per-row Ping run
   * can never overlap: two live runs would each merge into
   * their own `current` array and repaint over each other.
   * BUILD 2056 (WS-A, A1) supersedes the W6 refusal half: the
   * 2055 panel had no busy affordance and a refused tap was
   * simply ignored — on the owner's PC that read as a dead
   * button (2055-pingall-diagnosis). A run now paints its
   * in-flight state on the chips (see setPingBusy + the
   * pingInFlight-aware chip labels in paintRows) and a refused
   * tap paints a visible note in the panel, never silence.
   * BUILD 2056 (adversarial round 2, L6) supersedes the W6
   * placement: the flag is now the MODULE-scope
   * mozillaPingInFlight (declared above paintMozillaLocations)
   * — a repaint mid-run builds a new painter closure, and a
   * per-closure flag let the new panel start a second run
   * while the old run's finally cleared its busy state. The
   * alias below keeps every painter body reading the ONE
   * shared flag: every `mozillaPingInFlight` read/write in
   * this painter body below is that one module flag. */
  const paintRows = locations => {
    /* The list this paint stands on: runPing merges streamed
     * records into it (by code) and repaints as each lands. */
    const current = (locations || []).slice();
    const sorted = window.EmberControllers.sortMozillaLocationsByPing(current);
    panel.innerHTML = '<div class="mozilla-locations-head"><div class="t"><div class="nm">Mozilla Locations</div>' +
      '<div class="ds mozilla-locations-note">Loaded in the app from the Mozilla core. Tap a location to choose it; Ping all measures real delay through the core.</div></div>' +
      '<div class="val"><span class="chipbtn o mozilla-ping-all' + (mozillaPingInFlight ? ' mozilla-ping-busy' : '') + '" data-ember-wired="1">' + (mozillaPingInFlight ? 'Pinging\u2026' : 'Ping all') + '</span></div></div>' +
      '<div class="mozilla-ping-error"' + (pingErrorText ? '' : ' style="display:none"') + '>' + esc(pingErrorText) + '</div>' +
      '<div class="mozilla-location-rows">' +
      sorted.map(loc => {
        const p = window.EmberControllers.mozillaLocationPing(loc);
        /* BUILD 2055 (WS1, D3): a failed location paints its
         * REASON (the core's own error words, truncated sane),
         * never the bare word "Failed" alone. */
        const reason = p.error.length > 90 ? p.error.slice(0, 87) + '\u2026' : p.error;
        const right = p.ms > 0 ? p.ms + ' ms' : (p.error ? 'Failed \u2014 ' + reason : '—');
        return '<div class="krow mozilla-location-row" data-code="' + esc(loc.code || '') + '">' +
          '<div class="t"><div class="nm">' + esc(loc.city || loc.name || loc.code || '') + '</div>' +
          '<div class="ds">' + esc(loc.name || '') + (loc.server ? ' · ' + esc(loc.server) : '') + (loc.recommended ? ' · Recommended' : '') + '</div></div>' +
          '<div class="val">' + esc(right) + ' <span class="mozilla-ping-one' + (mozillaPingInFlight ? ' mozilla-ping-busy' : '') + '" data-ember-wired="1" data-code="' + esc(loc.code || '') + '">' + (mozillaPingInFlight ? 'Pinging\u2026' : 'Ping') + '</span></div></div>';
      }).join('') + '</div>';
    /* BUILD 2054 (F1): the sign-in gate, shared by Ping all
     * and the per-row Ping chips. Ping is gated behind
     * sign-in (contract §7): the core measures through a
     * Guardian pass and fails with no accounts at all — say
     * so in-app before calling. BUILD 2048J (L2):
     * core-UNREACHABLE and NO-ACCOUNT are two different
     * failures with two different messages — the pre-fix gate
     * swallowed the status error and misreported an
     * unreachable core as "sign in first". */
    const pingGate = async () => {
      let st = null, coreErr = null;
      try { st = await CTRLS.mozilla.guardianStatus(); } catch (e) { coreErr = e; }
      if (coreErr) {
        throw new Error('The Mozilla core is unreachable — ping cannot run until the core answers: ' + (coreErr.message || coreErr));
      }
      const counts = (st && st.accounts) || {};
      if (!st || (!st.active_account && !(Number(counts.total) > 0))) {
        throw new Error('Sign in first — the Mozilla core cannot ping locations without an account (it measures through a Guardian pass).');
      }
      /* BUILD 2056 (WS-A, A2): pass freshness — the check the
       * 2055 diagnosis convicted this gate of skipping. The
       * pre-2056 gate checked only that an account exists, so
       * with a stale pass the core's offPass discovered it
       * alone — a direct-only Guardian acquire under the
       * 2-minute renew budget, in a panel with no busy state.
       * Now the gate consults the ONE shared freshness
       * predicate (controllers.js mozillaPassFreshEnough, via
       * the controller's passFreshEnough) on the status it
       * already fetched: fresh ⇒ run as before. NOT fresh ⇒
       * route through the SAME bootstrap handoff connect uses
       * FIRST (prepareIfNeeded, forced so the no-donor state
       * names itself instead of proceeding): it starts a
       * configured donor itself and confirms via passReady.
       * A 'failed' verdict throws its message VERBATIM —
       * runPing paints it in the panel and NO ping POST is
       * issued; 'proceed' runs the ping on the pass the
       * prepare just confirmed. */
      if (!CTRLS.mozilla.passFreshEnough(st && st.pass_expires_at, Date.now())) {
        const verdict = await CTRLS.mozilla.prepareIfNeeded({ force: true });
        if (!verdict || verdict.verdict !== 'proceed') {
          throw new Error((verdict && verdict.message) ||
            'The stored Guardian pass is not fresh and the bootstrap prepare did not confirm one — ping did not run.');
        }
      }
    };
    /* BUILD 2056 (WS-A, A1): the busy affordance. While a run
     * is in flight the Ping all chip and every per-row chip
     * read "Pinging…" and carry .mozilla-ping-busy. paintRows
     * renders the same state from mozillaPingInFlight, so streamed
     * repaints keep it; this helper flips the LIVE elements
     * at run start/settle without waiting for a repaint. */
    const setPingBusy = busy => {
      panel.querySelectorAll('.mozilla-ping-all').forEach(chip => {
        chip.textContent = busy ? 'Pinging\u2026' : 'Ping all';
        if (busy) chip.classList.add('mozilla-ping-busy'); else chip.classList.remove('mozilla-ping-busy');
      });
      panel.querySelectorAll('.mozilla-ping-one').forEach(chip => {
        chip.textContent = busy ? 'Pinging\u2026' : 'Ping';
        if (busy) chip.classList.add('mozilla-ping-busy'); else chip.classList.remove('mozilla-ping-busy');
      });
    };
    const runPing = async codes => {
      /* BUILD 2055 (W6): single-flight — a second invocation
       * while a run is in flight is refused outright; the
       * in-flight run continues untouched. Both the Ping-all
       * button and the per-row chips funnel through here, so
       * the guard lives here. */
      if (mozillaPingInFlight) {
        /* BUILD 2056 (WS-A, A1): a refused tap is NAMED, never
         * silent — the owner's 2055 verdict was that the
         * button "does nothing". The note paints the panel's
         * persistent line directly (not pingErrorText): the
         * in-flight run's own repaints replace it as results
         * land, and its settle leaves the line as the run
         * itself left it. */
        const noteEl = panel.querySelector('.mozilla-ping-error');
        if (noteEl) {
          noteEl.textContent = 'A ping run is already in progress \u2014 wait for it to finish.';
          noteEl.style.display = '';
        }
        return;
      }
      mozillaPingInFlight = true;
      /* BUILD 2056 (WS-A, A1): the busy state paints at run
       * START — before the gate and the core's pass
       * resolution, the exact window that was silent in 2055. */
      setPingBusy(true);
      try {
      /* BUILD 2055 (WS1): a new run clears the previous run's
       * failure line first — in the variable (so repaints
       * keep it cleared) and in the live element. */
      pingErrorText = '';
      const staleErr = panel.querySelector('.mozilla-ping-error');
      if (staleErr) { staleErr.textContent = ''; staleErr.style.display = 'none'; }
      try {
        await pingGate();
        /* Each streamed record merges into the CURRENT list
         * (matched by code; the stream record's `error` is
         * stored as the GET shape's ping_error too) and the
         * rows repaint IMMEDIATELY — a row shows its ms or
         * its failure as its own result lands, not at the
         * end of the run. Unreported locations keep their
         * previous/"—" state. */
        await CTRLS.mozilla.pingLocations(codes, rec => {
          if (!rec || !rec.code) return;
          const merged = { ping_ms: rec.ping_ms, ping_error: rec.error || '', error: rec.error || '' };
          const idx = current.findIndex(l => l && l.code === rec.code);
          if (idx >= 0) current[idx] = { ...current[idx], ...merged };
          else current.push({ ...rec, ...merged });
          paintRows(current);
        });
      } catch (e) {
        /* Whole-ping failure (e.g. the 409 pass-state refusal):
         * a PERSISTENT line inside the locations panel carries
         * the error verbatim — in addition to the caller's
         * banner. Rows are NEVER reset: results already
         * painted stay painted. */
        pingErrorText = String((e && e.message) || e);
        const errEl = panel.querySelector('.mozilla-ping-error');
        if (errEl) { errEl.textContent = pingErrorText; errEl.style.display = ''; }
        else paintRows(current);
        throw e;
      }
      // Display comes from a fresh GET /api/locations (the
      // core merges the measurement into the list it serves).
      const fresh = await CTRLS.mozilla.locations();
      paintRows((fresh && fresh.locations) || []);
      } finally {
        /* W6: the flight ends only when the run has FULLY
         * settled (stream + authoritative refresh, or the
         * rethrown failure) — never mid-run. BUILD 2056
         * (A1): the busy state ends with it, on the live
         * elements (the final repaint above still rendered
         * with the flight flag set). */
        mozillaPingInFlight = false;
        setPingBusy(false);
      }
    };
    const pingBtn = panel.querySelector('.mozilla-ping-all');
    if (pingBtn) pingBtn.onclick = async () => {
      try { await runPing(sorted.map(l => l.code).filter(Boolean)); }
      catch (e) { paintMozillaError(e); showSvcError(e); }
    };
    /* BUILD 2054 (F1): per-location ping — the same gate and
     * the same core call with ONE code; the row's own click
     * stays the location pick, so the chip stops propagation. */
    panel.querySelectorAll('.mozilla-ping-one').forEach(chip => {
      chip.onclick = async ev => {
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        try { await runPing([chip.dataset.code].filter(Boolean)); }
        catch (e) { paintMozillaError(e); showSvcError(e); }
      };
    });
    panel.querySelectorAll('.mozilla-location-row').forEach(row => {
      row.style.cursor = 'pointer';
      row.onclick = async () => {
        try {
          /* BUILD 2048J (M5): a pick while Connected restarts
           * the core proxy — the controller drops the word to
           * Connecting and re-proves before Connected stands
           * again; the note says which shape actually happened. */
          const wasConnected = isConnectedWord(engineState.get('mozilla'));
          await CTRLS.mozilla.setLocation(row.dataset.code || '');
          showSvcNote(wasConnected
            ? 'Mozilla location set to ' + (row.dataset.code || 'recommended') + ' — the core proxy restarted on it and the connection was re-verified.'
            : 'Mozilla location set to ' + (row.dataset.code || 'recommended') + ' — connect from the ring to run it.');
        } catch (e) { paintMozillaError(e); showSvcError(e); }
      };
    });
  };
  try {
    const list = await CTRLS.mozilla.locations();
    const locations = (list && list.locations) || [];
    if (!locations.length) {
      panel.innerHTML = '<div class="t"><div class="nm">Mozilla Locations</div>' +
        '<div class="ds">The core reports no locations yet — sign in first, then this list loads in the app.</div></div>';
      return;
    }
    paintRows(locations);
  } catch (e) {
    panel.innerHTML = '<div class="t"><div class="nm">Mozilla Locations</div>' +
      '<div class="ds">The core did not answer: ' + esc(e.message || String(e)) + '</div></div>';
  }
}
/* The core's web dashboard, kept ONLY as a diagnostics link
 * (BUILD 2048E): the old host exposed the same affordance as a
 * Settings "Web dashboard" row ("Advanced settings and more
 * tools") — it is never the sign-in or locations surface. */
async function mozillaDashboardLink() {
  await CTRLS.mozilla.ensureCoreRunning();
  const url = await CTRLS.mozilla.sessionLink();
  // FIX ROUND 1 (M3): shell:open returns a boolean — a refused
  // open must surface honestly, never claim success.
  const opened = await window.ember.openExternal(url);
  if (!opened) throw new Error('The dashboard link could not be opened in your browser.');
  showSvcNote('Core web dashboard opened (diagnostics) — the link works once and expires in 15 minutes. Sign-in and locations live in the app.');
}
/* Mozilla sign-out (BUILD 2048G): the core's account-delete
 * (DELETE /api/accounts/{id}, mozilla-flow-contract §5) is the
 * sign-out surface — CTRLS.mozilla.signOut removes every
 * signed-in account from the core, then the account card and
 * locations repaint from the core's new state. */
async function mozillaSignOut() {
  const removed = await CTRLS.mozilla.signOut();
  showSvcNote('Mozilla sign-out complete — ' + removed + ' account(s) removed from the core.');
  await paintMozillaAccount();
  await paintMozillaLocations();
}
async function mozillaPrepare() {
  /* BUILD 2049 (Item 1, D2/D4): "Prepare now" is the force:true
   * form of the same prepareIfNeeded the connect toggle runs —
   * the chosen donor is started, waited on, prepared through,
   * and stopped by the controller. The old hardcoded
   * 127.0.0.1:10808 borrow-a-live-V2Ray shape is deleted. */
  const verdict = await CTRLS.mozilla.prepareIfNeeded({ force: true });
  if (verdict && verdict.verdict === 'failed') {
    throw new Error(verdict.message || 'Bootstrap via the chosen donor failed.');
  }
  if (verdict && verdict.verdict === 'cancelled') {
    showSvcNote('Guardian pass prepare cancelled.');
    return null;
  }
  const st = await CTRLS.mozilla.guardianStatus().catch(() => null);
  const exp = st && st.pass_expires_at ? Number(st.pass_expires_at) : 0;
  showSvcNote('Guardian pass prepared' + (exp
    ? ' — expires ' + new Date(exp * 1000).toLocaleString() : '') + '.');
  return st;
}
/* BUILD 2049 (Item 1, D4/D5/D6): the Bootstrap card — the
 * mobile MozillaBootstrapCard mirror, painted into the Mozilla
 * account card: five donor pills bound to the persisted
 * mozillaBootstrap setting; when 'relay' is chosen, the Worker
 * relay URL + key fields and a Save action (CTRLS.mozilla.
 * saveRelay — the key goes straight to the core's owner-only
 * config and is never echoed back); the status line reads the
 * shared freshness predicate + the chosen donor. */
const MOZILLA_DONORS = [
  ['off', 'Off'], ['psiphon', 'Psiphon'], ['v2ray', 'V2Ray'], ['warp', 'WARP'], ['relay', 'Relay'],
];
function paintMozillaBootstrapCard(st) {
  const card = cardByHead(document, /account/i);
  if (!card) return;
  let host = card.querySelector('.mozilla-bootstrap');
  if (!host) {
    host = document.createElement('div');
    host.className = 'line mozilla-bootstrap';
    card.appendChild(host);
  }
  const donor = settingGet('mozillaBootstrap') || 'off';
  const exp = st && st.pass_expires_at ? Number(st.pass_expires_at) : 0;
  const fresh = window.EmberControllers.mozillaPassFreshEnough(exp, Date.now());
  const donorName = (MOZILLA_DONORS.find(d => d[0] === donor) || MOZILLA_DONORS[0])[1];
  const statusLine = fresh ? 'Pass ready'
    : donor === 'off' ? 'Direct'
    : donor === 'relay' ? 'Bootstrap via Cloudflare relay on next connect'
    : 'Bootstrap via ' + donorName + ' on next connect';
  /* BUILD 2049 WS-C (review H-4): this card is repainted by the
   * 2 s Mozilla status poll — the relay URL/key inputs must
   * survive the repaint WITH their typed values and focus, or
   * the relay (the only engine-independent egress) is
   * effectively unenterable: whatever the user typed was
   * destroyed at the next tick. Capture value + focus before
   * the rebuild, restore both onto the fresh nodes after it. */
  const prevUrl = host.querySelector('.mozilla-relay-url');
  const prevKey = host.querySelector('.mozilla-relay-key');
  const savedUrl = prevUrl ? prevUrl.value : null;
  const savedKey = prevKey ? prevKey.value : null;
  const activeEl = document.activeElement;
  const focusCls = activeEl && activeEl.classList && activeEl.classList.contains('mozilla-relay-url')
    ? 'mozilla-relay-url'
    : activeEl && activeEl.classList && activeEl.classList.contains('mozilla-relay-key')
      ? 'mozilla-relay-key' : null;
  host.innerHTML = '<div class="mozilla-bootstrap-status">' + esc(statusLine) + '</div>' +
    '<div class="mozilla-bootstrap-pills">' +
    MOZILLA_DONORS.map(([key, label]) =>
      '<span class="chipbtn mozilla-donor-pill' + (key === donor ? ' o' : '') + '" data-donor="' + key + '" data-ember-wired="1">' + label + '</span>').join('') +
    '</div>' +
    (donor === 'relay'
      ? '<input class="mozilla-relay-url" type="text" placeholder="Worker relay URL" style="width:100%">' +
        '<input class="mozilla-relay-key" type="password" placeholder="Relay key" style="width:100%">' +
        '<span class="chipbtn o mozilla-relay-save" data-ember-wired="1">Save relay</span>'
      : '');
  /* WS-C (H-4): restore the relay inputs' values + focus onto
   * the rebuilt nodes (see the capture above). */
  if (savedUrl !== null || savedKey !== null) {
    const urlIn = host.querySelector('.mozilla-relay-url');
    const keyIn = host.querySelector('.mozilla-relay-key');
    if (urlIn && savedUrl !== null) urlIn.value = savedUrl;
    if (keyIn && savedKey !== null) keyIn.value = savedKey;
    if (focusCls) {
      const focusTarget = focusCls === 'mozilla-relay-url' ? urlIn : keyIn;
      if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus();
    }
  }
  host.querySelectorAll('.mozilla-donor-pill').forEach(pill => {
    pill.style.cursor = 'pointer';
    pill.onclick = async () => {
      await persistSetting('mozillaBootstrap', pill.dataset.donor);
      paintMozillaBootstrapCard(st);
    };
  });
  const saveBtn = host.querySelector('.mozilla-relay-save');
  if (saveBtn) saveBtn.onclick = async () => {
    try {
      const url = (host.querySelector('.mozilla-relay-url') || {}).value || '';
      const key = (host.querySelector('.mozilla-relay-key') || {}).value || '';
      await CTRLS.mozilla.saveRelay(url.trim(), key);
      showSvcNote('Bootstrap relay saved in the Mozilla core.');
    } catch (e) { paintMozillaError(e); showSvcError(e); }
  };
}
function wireEngineSection() {
  const eng = store.selectedEngine || 'mozilla';
  document.querySelectorAll('#app .engine-section .srow').forEach(row => {
    const val = row.querySelector('.val');
    if (!val || val.querySelector('.tgl')) return;
    const act = val.dataset.act || '';
    const go = fn => { val.style.cursor = 'pointer'; val.onclick = () => { Promise.resolve().then(fn).catch(e => showSvcError(e)); }; };
    if (act === 'info') {
      /* BUILD 2054 (dead-control sweep): a pure-information
       * row is not a control — plain text, no chevron, no
       * not-allowed cursor (the BUILD 2044 rule the Mozilla
       * page's own Core krow already follows). */
      const c = val.querySelector('.chev'); if (c) c.remove();
      val.style.cursor = 'default'; row.style.cursor = 'default';
    }
    else if (act === 'dis') disableWithReason(val, val.dataset.reason || 'Nothing to configure here in this build.');
    else if (act === 'servers') go(() => { location.hash = '#/servers'; });
    else if (act === 'urPage') go(() => { location.hash = '#/urnetwork'; });
    else if (act === 'lanternServer') go(() => cycleLanternServer(val));
    else if (act === 'warpEndpoint') go(cycleWarpEndpoint);
    else if (act === 'warpScan') go(async () => {
      const el = document.getElementById('warp-endpoints');
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center' });
      await runWarpEndpointScan();
    });
    else if (act === 'warpRegister') go(async () => { await CTRLS.warp.register(true); await refreshWarpDisplay(); showSvcNote('WARP identity registered with Cloudflare.'); });
    else if (act === 'ovpnImport') go(() => pickImportFile());
    else if (act === 'protoSwap') go(() => { location.hash = eng === 'emberwarp' ? '#/masque' : '#/emberwarp'; });
    else if (act === 'guardianStatus') go(() => refreshGuardianRow(val, row));
    else if (act === 'mozillaPrepare') go(async () => {
      await mozillaAction(mozillaPrepare)();
      await refreshGuardianRow(val, row);
    });
    else if (act === 'mozillaSignIn') go(mozillaAction(mozillaSignIn));
    else if (act === 'mozillaDashboard') go(mozillaAction(mozillaDashboardLink));
    else if (act === 'corePick') {
      const paint = () => { val.textContent = (settingGet('emberwarpEngine') || 'aether') + ' ›'; };
      paint();
      go(async () => {
        const next = settingGet('emberwarpEngine') === 'aether' ? 'usque' : 'aether';
        await persistSetting('emberwarpEngine', next);
        paint();
        showSvcNote('EmberWarp core: ' + next + ' — applies on the next connect.');
      });
    }
    else disableWithReason(val, 'Nothing to configure here in this build.');
  });
}

/* ---------- app lock PIN (task 5) ----------
 * The PIN itself is never stored: its SHA-256 hex digest lives in
 * the safeStorage vault under the secret key 'appLockPinHash'
 * (window.ember.secrets). settings.appLock (bool) arms the lock. */
const APP_LOCK_PIN_KEY = 'appLockPinHash';
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function setPinFlow() {
  const has = await window.ember.secrets.has(APP_LOCK_PIN_KEY).catch(() => false);
  if (has) {
    const cur = await emberPrompt('Current PIN:', '', 'password');
    if (cur == null) return false;
    if (await sha256Hex(cur) !== await window.ember.secrets.get(APP_LOCK_PIN_KEY)) {
      showSvcError(new Error('Wrong current PIN.')); return false;
    }
  }
  const p1 = await emberPrompt('New PIN (at least 4 characters):', '', 'password');
  if (!p1) return false;
  if (p1.length < 4) { showSvcError(new Error('PIN must be at least 4 characters.')); return false; }
  const p2 = await emberPrompt('Confirm the new PIN:', '', 'password');
  if (p2 !== p1) { showSvcError(new Error('PINs do not match.')); return false; }
  await window.ember.secrets.set(APP_LOCK_PIN_KEY, await sha256Hex(p1));
  showSvcNote('App-lock PIN set.');
  return true;
}
async function wireAppLockRows() {
  const card = findCard('Privacy & sync');
  if (!card) return;
  const row = [...card.querySelectorAll('.srow')].find(r => /app lock/i.test(rowLabelOf(r)));
  if (!row) return;
  const val = row.querySelector('.val');
  const paint = async () => {
    const has = await window.ember.secrets.has(APP_LOCK_PIN_KEY).catch(() => false);
    if (val) val.textContent = settingGet('appLock') && has ? 'On ›' : (has ? 'Off ›' : 'Set PIN ›');
    const setLbl = document.getElementById('pin-set-val');
    if (setLbl) setLbl.textContent = has ? 'Change ›' : 'Set ›';
  };
  if (val) {
    val.style.cursor = 'pointer';
    val.onclick = async e => {
      if (e && e.stopPropagation) e.stopPropagation();
      try {
        const has = await window.ember.secrets.has(APP_LOCK_PIN_KEY).catch(() => false);
        if (!settingGet('appLock')) {
          if (!has && !(await setPinFlow())) { await paint(); return; }
          await persistSetting('appLock', true);
          showSvcNote('App lock on — Ember will ask for the PIN when it opens.');
        } else {
          const pin = await emberPrompt('Enter your PIN to turn off the app lock:', '', 'password');
          if (pin == null) return;
          if (await sha256Hex(pin) !== await window.ember.secrets.get(APP_LOCK_PIN_KEY)) {
            showSvcError(new Error('Wrong PIN.')); return;
          }
          await persistSetting('appLock', false);
          showSvcNote('App lock off.');
        }
      } catch (e) { showSvcError(e); }
      await paint();
    };
    // FIX-ROUND3: the whole app-lock row runs the same flow.
    bindSrowValRow(row, val, () => { if (val.onclick) val.onclick(); });
  }
  if (!document.getElementById('applock-pin-rows')) {
    const wrap = document.createElement('div');
    wrap.id = 'applock-pin-rows';
    wrap.innerHTML =
      '<div class="srow"><div><div class="t">Lock PIN</div><div class="d">Set or change the app-lock PIN — only its SHA-256 hash is kept, in the vault</div></div><span class="val" id="pin-set-val">Set ›</span></div>' +
      '<div class="srow"><div><div class="t">Remove PIN</div><div class="d">Remove the PIN and turn the app lock off</div></div><span class="val" id="pin-remove-val">›</span></div>' +
      '<div class="srow"><div><div class="t">Fingerprint / face unlock</div><div class="d">Biometric unlock</div></div><span class="val" id="pin-bio-val">›</span></div>';
    row.after(wrap);
    const setVal = wrap.querySelector('#pin-set-val');
    setVal.style.cursor = 'pointer';
    setVal.onclick = async e => { if (e && e.stopPropagation) e.stopPropagation(); if (await setPinFlow()) render(); };
    // FIX-ROUND3: whole-row clicks for the PIN rows too.
    bindSrowValRow(setVal.closest('.srow'), setVal, () => { if (setVal.onclick) setVal.onclick(); });
    const remVal = wrap.querySelector('#pin-remove-val');
    remVal.style.cursor = 'pointer';
    remVal.onclick = async e => {
      if (e && e.stopPropagation) e.stopPropagation();
      try {
        const has = await window.ember.secrets.has(APP_LOCK_PIN_KEY).catch(() => false);
        if (!has) { showSvcNote('No app-lock PIN is set.'); return; }
        const pin = await emberPrompt('Enter your PIN to remove it:', '', 'password');
        if (pin == null) return;
        if (await sha256Hex(pin) !== await window.ember.secrets.get(APP_LOCK_PIN_KEY)) {
          showSvcError(new Error('Wrong PIN.')); return;
        }
        await window.ember.secrets.set(APP_LOCK_PIN_KEY, '');
        await persistSetting('appLock', false);
        showSvcNote('App-lock PIN removed; app lock off.');
        render();
      } catch (e) { showSvcError(e); }
    };
    bindSrowValRow(remVal.closest('.srow'), remVal, () => { if (remVal.onclick) remVal.onclick(); });
    disableWithReason(wrap.querySelector('#pin-bio-val'),
      'Windows Hello biometrics are not wired in this shell — the PIN is the unlock method here.');
  }
  await paint();
}
/* Boot gate: when appLock is on AND a PIN exists, block the UI
 * behind a lock overlay until the correct PIN is entered. */
async function appLockGate() {
  if (meta.shoot) return; // screenshot mode never locks
  if (!settingGet('appLock')) return;
  const has = await window.ember.secrets.has(APP_LOCK_PIN_KEY).catch(() => false);
  if (!has) return;
  const hash = await window.ember.secrets.get(APP_LOCK_PIN_KEY).catch(() => null);
  if (!hash) return;
  await new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'ember-dialog-wrap';
    wrap.innerHTML = '<div class="ember-dialog">' +
      '<div class="ember-dialog-msg">Ember is locked — enter your PIN.</div>' +
      '<input class="ember-dialog-input" type="password" id="lock-pin">' +
      '<div class="ember-dialog-msg" id="lock-err" style="min-height:18px"></div>' +
      '<div class="ember-dialog-row"><button class="ember-dialog-btn ok" id="lock-ok">Unlock</button></div></div>';
    document.body.appendChild(wrap);
    const input = wrap.querySelector('#lock-pin');
    input.focus();
    const tryUnlock = async () => {
      if (await sha256Hex(input.value) === hash) { wrap.remove(); resolve(); }
      else { wrap.querySelector('#lock-err').textContent = 'Wrong PIN — try again.'; input.select(); }
    };
    wrap.querySelector('#lock-ok').onclick = tryUnlock;
    input.addEventListener('keydown', e => { if (e.key === 'Enter') tryUnlock(); });
  });
}

/* ---------- backup / restore (task 6) ---------- */
async function exportBackup() {
  const r = await window.ember.backupExport();
  if (!r || r.cancelled) return;
  if (!r.ok) throw new Error(r.error || 'Backup export failed.');
  // FIX-ADV M1 — honesty, both directions: the file is a
  // PLAIN-TEXT credential dump (profile UUIDs/passwords/keys,
  // WireGuard private keys, OpenVPN key material, subscription
  // URLs), and it silently OMITS the vault-held secrets, so a
  // restore is not complete without re-entering them.
  showSvcNote('Backup exported to ' + r.path + '. WARNING: this file contains profile credentials in PLAIN TEXT — guard it like a key file. ' +
    'Vault-held items are NOT included (URnetwork API keys, the LAN-sharing password, the app-lock PIN) — they must be re-entered after a restore.');
}
/* FIX-ADV M2: the canonical top-level store keys a backup may
 * carry — main.js DEFAULT_STATE's keys (version, selectedEngine,
 * profiles, subscriptions, selectedProfileId, settings,
 * engineSettings, urnetworkAccounts, lantern, warpProfile,
 * lastDailyReportDate) plus 'groups' (profile-group bookkeeping
 * the renderer keeps alongside them). Anything else in an import
 * file is dropped and counted, never transplanted. */
const BACKUP_STORE_KEYS = ['version', 'selectedEngine', 'profiles', 'subscriptions',
  'selectedProfileId', 'settings', 'engineSettings', 'urnetworkAccounts', 'lantern',
  'warpProfile', 'lastDailyReportDate', 'groups'];
/* A profile entry is importable only if it is a plain object
 * carrying at least one identity the app can act on (a protocol,
 * a source link, or inline config text); survivors are passed
 * through EmberProfiles.normalizeProfile like every other
 * profile the store ever holds. */
function backupProfileValid(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return false;
  return (typeof p.protocol === 'string' && !!p.protocol)
    || (typeof p.link === 'string' && !!p.link)
    || (typeof p.confText === 'string' && !!p.confText)
    || (typeof p.configText === 'string' && !!p.configText);
}
async function importBackup() {
  const r = await window.ember.backupImport();
  if (!r || r.cancelled) return;
  if (!r.ok) throw new Error(r.error || 'Backup import failed.');
  const d = r.data;
  if (!d || typeof d !== 'object' || Array.isArray(d) ||
      !d.settings || typeof d.settings !== 'object' || Array.isArray(d.settings) ||
      !Array.isArray(d.profiles)) {
    throw new Error('That file is not an Ember backup — it must carry a settings object and a profiles list.');
  }
  // Validate BEFORE anything is transplanted (FIX-ADV M2):
  // unknown top-level keys dropped, profiles normalised with
  // invalid entries dropped, subscription entries required to
  // be objects with an http(s) url (their urls become fetch
  // targets for the boot-time auto-refresh).
  let dropped = 0;
  const clean = {};
  for (const k of Object.keys(d)) {
    if (!BACKUP_STORE_KEYS.includes(k)) { dropped++; continue; }
    clean[k] = d[k];
  }
  const profiles = [];
  for (const p of d.profiles) {
    if (backupProfileValid(p)) profiles.push(EP.normalizeProfile(p));
    else dropped++;
  }
  clean.profiles = profiles;
  if (clean.subscriptions !== undefined) {
    if (!Array.isArray(clean.subscriptions)) { dropped++; delete clean.subscriptions; }
    else {
      const subs = [];
      for (const s of clean.subscriptions) {
        if (s && typeof s === 'object' && !Array.isArray(s) &&
            typeof s.url === 'string' && /^https?:\/\//i.test(s.url)) subs.push(s);
        else dropped++;
      }
      clean.subscriptions = subs;
    }
  }
  if (!(await emberConfirm('Replace ALL Ember data (settings, profiles, subscriptions) with this backup?'))) return;
  for (const k of Object.keys(clean)) await window.ember.store.set(k, clean[k]);
  store = await window.ember.store.get();
  window.__emberSettings = store.settings || {};
  render();
  showSvcNote('Backup imported — ' + profiles.length + ' profile(s) imported, ' + dropped + ' invalid entr' + (dropped === 1 ? 'y' : 'ies') + ' dropped.');
}

/* ---------- RegionHop card (task 7) ---------- */
async function wireRegionHopCard(card) {
  const rows = [...card.querySelectorAll('.srow')];
  const first = rows.find(r => rowLabelOf(r) === 'RegionHop');
  if (first) { const val = first.querySelector('.val'); if (val) makeToggle(val, 'regionHopEnabled'); }
  const statusRow = document.createElement('div');
  statusRow.className = 'srow';
  statusRow.innerHTML = '<div><div class="t">Relay profiles</div><div class="d">Checking RegionHop defaults…</div></div>' +
    '<span class="val"><button class="chipbtn o" data-action="rh-create">Create relay profiles</button></span>';
  card.appendChild(statusRow);
  const dEl = statusRow.querySelector('.d');
  const btn = statusRow.querySelector('[data-action="rh-create"]');
  const st = await REGIONHOP.status().catch(e => ({ available: false, enabled: false, locations: [], reason: String(e.message || e) }));
  const panelRow = rows.find(r => rowLabelOf(r) === 'Panel URL');
  if (panelRow) {
    const v = panelRow.querySelector('.val');
    if (v) disableWithReason(v, 'The panel URL ships in the build-time RegionHop defaults and is not editable here.');
  }
  const locRow = rows.find(r => rowLabelOf(r) === 'Locations');
  if (locRow) {
    const v = locRow.querySelector('.val');
    if (v) {
      v.textContent = st.available ? st.locations.length + ' location(s) ›' : '—';
      disableWithReason(v, 'Locations come from the build-time RegionHop defaults; nothing to edit here.');
    }
  }
  if (st.available) {
    dEl.textContent = 'Available — exits: ' + st.locations.map(l => String(l.name).toUpperCase()).join(', ') +
      (st.enabled ? '' : ' · RegionHop is off — turn it on above to create profiles.');
  } else {
    dEl.textContent = st.reason || 'RegionHop is unavailable in this build.';
  }
  if (!st.available) disableWithReason(btn, st.reason || 'RegionHop is unavailable in this build.');
  else if (!st.enabled) disableWithReason(btn, 'RegionHop is off — turn it on above first.');
  else btn.onclick = async () => {
    try {
      const ps = await REGIONHOP.makeProfiles();
      const fresh = ps.filter(p => !(store.profiles || []).some(x => x.id === p.id));
      if (fresh.length) await addProfiles(fresh);
      showSvcNote(fresh.length
        ? fresh.length + ' RegionHop relay profile(s) added — find them on the Servers page.'
        : 'RegionHop relay profiles already exist — see Servers.');
    } catch (e) { showSvcError(e); }
  };
}

/* ---------- DPI Lab strategy scan (BUILD 2047, item 11) ----------
 * The REAL Senpai-class scan, built from what already ships: for
 * each zapret strategy, start ciadpi with it (ByeDpiController —
 * which itself waits for the SOCKS to answer), run ONE small real
 * fetch through its SOCKS (127.0.0.1:20864) via the speedTest
 * bridge, record pass/fail + elapsed + the verbatim error, then
 * stop ciadpi before the next strategy. Sequential throughout.
 * Afterwards the previously running strategy is restored if the
 * lab was running; if it was stopped, the lab is left stopped.
 * No result is invented: a strategy that errors shows its error. */
const DPI_SCAN_URL = 'https://speed.cloudflare.com/__down?bytes=1000';
let dpiScanCancelRequested = false;
function dpiScanResultText(label, r) {
  if (!r) return label + ' — not run';
  if (r.ok) return label + ' — works · ' + r.ms + ' ms';
  return label + ' — fails: ' + (r.error || 'unknown error');
}
async function scanDpiStrategies(onLine) {
  if (BYEDPI.hopOwned) {
    throw new Error('ciadpi is currently the V2Ray ByeDPI hop — disconnect V2Ray before running the strategy scan.');
  }
  if (!window.ember || typeof window.ember.speedTest !== 'function') {
    throw new Error('speedTest bridge unavailable — cannot run a real fetch through ciadpi.');
  }
  const wasRunning = BYEDPI.running;
  const prevStrategy = BYEDPI.strategy;
  const results = [];
  dpiScanCancelRequested = false;
  try {
    for (const s of ZAPRET_STRATEGIES) {
      if (dpiScanCancelRequested) {
        results.push({ id: s.id, label: s.label, ok: false, error: 'not run — scan cancelled' });
        if (onLine) onLine(results[results.length - 1], results.slice());
        continue;
      }
      const t0 = Date.now();
      let r;
      try {
        // Adversarial fix (2047 review H2): the stop between
        // strategies must be VERIFIED at the service — a
        // surviving ciadpi would answer the next strategy's
        // fetch on the shared port (false pass) or make its
        // proc.start refuse (false fail). If it will not die,
        // the scan aborts honestly instead of marching on.
        if (BYEDPI.running && !(await BYEDPI.stopVerified())) {
          throw new Error('ciadpi did not stop — scan aborted rather than risk a false result for this strategy');
        }
        await BYEDPI.start(s.id); // start() itself waits for the SOCKS to answer
        const fr = await window.ember.speedTest({ socksPort: BYEDPI.socksPort, url: DPI_SCAN_URL })
          .catch(e => ({ ok: false, error: String(e.message || e) }));
        r = fr && fr.ok
          ? { ok: true, ms: Date.now() - t0 }
          : { ok: false, error: (fr && fr.error) || 'fetch through the ciadpi SOCKS failed' };
      } catch (e) {
        r = { ok: false, error: String(e.message || e) };
      } finally {
        try { if (BYEDPI.running) await BYEDPI.stopVerified(); } catch { /* verified stop attempted between strategies */ }
      }
      const entry = { id: s.id, label: s.label, ...r };
      results.push(entry);
      if (onLine) onLine(entry, results.slice());
    }
  } finally {
    // Restore the lab's previous state exactly: running strategy
    // back on, or stopped stays stopped.
    if (wasRunning && prevStrategy && !BYEDPI.running) {
      try { await BYEDPI.start(prevStrategy); }
      catch (e) {
        if (onLine) onLine(null, results.slice(),
          'Restore of the previously running strategy (' + prevStrategy + ') failed: ' + (e.message || e));
      }
    }
  }
  return results;
}

/* ---------- DPI Lab card (task 7) ---------- */
function wireDpiLabCard(card) {
  const rows = [...card.querySelectorAll('.srow')];
  const first = rows.find(r => rowLabelOf(r) === 'DPI Strategy Lab');
  if (first) { const val = first.querySelector('.val'); if (val) makeToggle(val, 'dpiLabEnabled'); }
  // BUILD 2047 (item 11): the Senpai rows are no longer disabled —
  // they are the strategy scan's entry point, wired below once
  // the scan UI exists.
  const wrap = document.createElement('div');
  wrap.className = 'srow';
  wrap.style.display = 'block';
  wrap.innerHTML = '<div class="t">Strategy</div>' +
    '<div class="pchips" id="dpi-strats">' +
    ZAPRET_STRATEGIES.map((s, i) => '<span class="pchip' + (i === 0 ? ' sel' : '') + '">' + esc(s.label) + '</span>').join('') +
    '</div><div class="d" id="dpi-state" style="margin-top:6px"></div>' +
    '<div style="margin-top:8px"><button class="chipbtn o" data-action="dpi-toggle">' + (BYEDPI.running ? 'Stop' : 'Start') + '</button></div>' +
    '<div class="t" style="margin-top:12px">Strategy scan (Senpai)</div>' +
    '<div class="d">Starts each strategy in turn, fetches a real page through it, and reports works / fails per strategy.</div>' +
    '<div class="d" id="dpi-scan-results" style="margin-top:6px"></div>' +
    '<div style="margin-top:8px"><button class="chipbtn o" data-action="dpi-scan">Run strategy scan</button> ' +
    '<button class="chipbtn" data-action="dpi-scan-cancel" style="display:none">Cancel scan</button></div>';
  card.appendChild(wrap);
  let selected = (ZAPRET_STRATEGIES[0] || {}).id || null;
  wireChipGroup(wrap.querySelector('#dpi-strats'), name => {
    const s = ZAPRET_STRATEGIES.find(x => x.label === name);
    if (s) selected = s.id;
  });
  const stateEl = wrap.querySelector('#dpi-state');
  const btn = wrap.querySelector('[data-action="dpi-toggle"]');
  const enabled = settingGet('dpiLabEnabled') === true;
  stateEl.textContent = BYEDPI.running
    ? 'Running — strategy ' + (BYEDPI.strategy || '') + ' · ciadpi SOCKS on 127.0.0.1:20864 (no TUN; point an app at it).'
    : (enabled ? 'Stopped. Start runs ciadpi with the chosen desync strategy.'
               : 'The DPI Lab is off — turn it on above first.');
  if (!enabled && !BYEDPI.running) {
    disableWithReason(btn, 'The DPI Lab is off — turn it on above first (settings.dpiLabEnabled).');
  } else {
    btn.onclick = async () => {
      try {
        await BYEDPI.toggle(selected);
        showSvcNote(BYEDPI.running ? 'DPI Lab running — ciadpi SOCKS on 127.0.0.1:20864.' : 'DPI Lab stopped.');
      } catch (e) { showSvcError(e); }
      render();
    };
  }
  /* BUILD 2047 (item 11): the strategy scan UI + the Senpai rows
   * as its entry point. No render() after a scan — render would
   * wipe the results; the state line is repainted in place. */
  const scanResultsEl = wrap.querySelector('#dpi-scan-results');
  const scanBtn = wrap.querySelector('[data-action="dpi-scan"]');
  const cancelBtn = wrap.querySelector('[data-action="dpi-scan-cancel"]');
  let dpiScanning = false;
  const paintScanResults = list => {
    scanResultsEl.innerHTML = list.map(e => '<div>' + esc(dpiScanResultText(e.label, e)) + '</div>').join('');
  };
  const startScan = async () => {
    if (dpiScanning) return;
    dpiScanning = true;
    scanBtn.classList.add('dis'); cancelBtn.style.display = ''; cancelBtn.classList.remove('dis');
    scanResultsEl.textContent = 'Scanning — each strategy is started, fetched through, and stopped in turn…';
    try {
      const list = await scanDpiStrategies((entry, all, note) => {
        if (entry) paintScanResults(all);
        if (note) scanResultsEl.innerHTML += '<div>' + esc(note) + '</div>';
      });
      if (list.length) paintScanResults(list);
    } catch (e) {
      scanResultsEl.textContent = 'Scan failed: ' + (e.message || e);
    }
    dpiScanning = false;
    scanBtn.classList.remove('dis'); cancelBtn.style.display = 'none';
    stateEl.textContent = BYEDPI.running
      ? 'Running — strategy ' + (BYEDPI.strategy || '') + ' · ciadpi SOCKS on 127.0.0.1:20864 (no TUN; point an app at it).'
      : 'Stopped.';
    btn.textContent = BYEDPI.running ? 'Stop' : 'Start';
  };
  if (!enabled && !BYEDPI.running) {
    disableWithReason(scanBtn, 'The DPI Lab is off — turn it on above first (settings.dpiLabEnabled).');
  } else {
    scanBtn.style.cursor = 'pointer';
    scanBtn.onclick = () => { startScan().catch(() => {}); };
    cancelBtn.style.cursor = 'pointer';
    cancelBtn.onclick = () => { dpiScanCancelRequested = true; cancelBtn.classList.add('dis'); };
  }
  rows.forEach(r => {
    if (/senpai/i.test(rowLabelOf(r))) {
      const v = r.querySelector('.val');
      if (!v) return;
      if (!enabled && !BYEDPI.running) {
        disableWithReason(v, 'The DPI Lab is off — turn it on above first (settings.dpiLabEnabled).');
        return;
      }
      v.textContent = 'Scan ›';
      v.style.cursor = 'pointer';
      v.onclick = e => { if (e && e.stopPropagation) e.stopPropagation(); wrap.scrollIntoView({ block: 'center' }); startScan().catch(() => {}); };
      bindSrowValRow(r, v, () => { wrap.scrollIntoView({ block: 'center' }); startScan().catch(() => {}); });
    }
  });
  rows.forEach(r => {
    if (/open the strategy lab/i.test(rowLabelOf(r))) {
      const v = r.querySelector('.val');
      if (v) {
        v.style.cursor = 'pointer';
        v.onclick = e => { if (e && e.stopPropagation) e.stopPropagation(); wrap.scrollIntoView({ block: 'center' }); };
        // FIX-ROUND3: the whole row scrolls to the lab, not just .val.
        bindSrowValRow(r, v, () => wrap.scrollIntoView({ block: 'center' }));
      }
    }
  });
}

/* ---------- Logs page (task 8) ---------- */
let logsSource = 'all';
function logsHTML() {
  // BUILD 2044 (F5 fidelity): no cs sample for Logs — the same
  // language applies (centred band, kicker + hero, dock).
  return `<div class="stage"><div class="map"><img src="../assets/map_backdrop_home.webp" alt=""></div><div class="faint"></div>
  ${TITLEBAR_HTML}
  <div class="content"><div class="micro-o csline">Tab · Diagnostics</div>
  <div class="hero" style="margin-top:8px;text-align:center"><div class="word" style="font-size:40px">Logs</div>
  <div class="sub">What the Ember host has logged this session — engine output, exits and host state.</div></div>
  <div class="rows">
    <div class="krow"><div class="t"><div class="nm">Source</div><div class="ds">Log sources received from the host event stream.</div></div>
    <div class="val"><span class="pchips" id="logs-srcs"></span></div></div>
    <div class="krow"><div class="t"><div class="nm">Lines</div><div class="ds" id="logs-count">—</div></div>
    <div class="val"><button class="chipbtn" data-action="logs-clear">Clear</button> <button class="chipbtn o" data-action="logs-refresh">Refresh</button></div></div>
  </div>
  <div class="fieldbox" id="logs-view" style="white-space:pre-wrap;overflow:auto;max-height:400px;text-align:left;font-size:11.5px;line-height:1.5"></div>
  </div><div class="botshade"></div>${dockHTML()}</div>`;
}
function fillLogs() {
  const view = document.getElementById('logs-view');
  if (!view) return;
  const lines = LOGS.lines(logsSource === 'all' ? null : logsSource);
  const count = document.getElementById('logs-count');
  if (count) count.textContent = lines.length + ' line(s)' + (logsSource === 'all' ? ' across all sources' : ' from ' + logsSource);
  view.textContent = lines.length
    ? lines.map(e => (logsSource === 'all' && e.key ? '[' + e.key + '] ' : '') +
        new Date(e.ts).toLocaleTimeString() + '  ' + e.line).join('\n')
    : 'No log lines received yet — connect an engine and they will appear here.';
  view.scrollTop = view.scrollHeight; // auto-scrollback: newest lines in view
}
function wireLogsPage() {
  const srcs = document.getElementById('logs-srcs');
  if (!srcs) return;
  const keys = ['all', ...LOGS.keys()];
  if (!keys.includes(logsSource)) logsSource = 'all';
  srcs.innerHTML = keys.map(k => '<span class="pchip' + (k === logsSource ? ' sel' : '') + '">' + esc(k) + '</span>').join('');
  wireChipGroup(srcs, name => { logsSource = name; fillLogs(); });
  const refresh = document.querySelector('[data-action="logs-refresh"]');
  if (refresh) refresh.onclick = () => fillLogs();
  const clear = document.querySelector('[data-action="logs-clear"]');
  if (clear) clear.onclick = () => { LOGS.clear(logsSource === 'all' ? undefined : logsSource); render(); };
  fillLogs();
}

/* ---------- Settings page ---------- */
const DNS_PRESET_URLS = {
  'Global': 'https://dns.google/dns-query',
  'Shecan': 'https://free.shecan.ir/dns-query',
  'Electro': '78.157.42.100,78.157.42.101',
  '403.online': '10.202.10.202,10.202.10.102',
  'RadarGame': '10.202.10.10,10.202.10.11',
  'Begzar': '185.55.226.26,185.55.225.25',
};
const ROUTING_PRESETS = { 'Global': 'global', 'Bypass LAN': 'bypass-lan', 'Bypass Iran': 'bypass-iran', 'Direct all': 'direct-all' };
const DOMAIN_STRATEGIES = ['AsIs', 'IPIfNonMatch', 'IPOnDemand'];
function selectChip(container, chip) {
  container.querySelectorAll('.pchip').forEach(c => c.classList.remove('sel', 'fill'));
  chip.classList.add('sel');
}
function wireChipGroup(container, onPick) {
  if (!container) return;
  container.querySelectorAll('.pchip').forEach(chip => {
    chip.style.cursor = 'pointer';
    chip.onclick = () => { selectChip(container, chip); onPick(chip.textContent.trim()); };
  });
}
function dnsPresetGroup() {
  return [...document.querySelectorAll('#app .pchips')]
    .find(g => [...g.querySelectorAll('.pchip')].some(c => c.textContent.trim() === 'Shecan')) || null;
}
function markDnsPresetSelection() {
  const group = dnsPresetGroup();
  if (!group) return;
  const preset = settingGet('dnsPreset');
  const remote = settingGet('remoteDns');
  let matched = false;
  group.querySelectorAll('.pchip').forEach(c => {
    const name = c.textContent.trim();
    let on = false;
    if (name === 'Global') on = preset === 'google';
    else if (name !== 'Custom' && DNS_PRESET_URLS[name]) on = preset === 'custom' && remote === DNS_PRESET_URLS[name];
    if (on) matched = true;
    c.classList.toggle('sel', on); c.classList.remove('fill');
  });
  const custom = [...group.querySelectorAll('.pchip')].find(c => c.textContent.trim() === 'Custom');
  if (custom) custom.classList.toggle('sel', preset === 'custom' && !matched);
}
function markLocalDnsSelection() {
  const group = [...document.querySelectorAll('#app .pchips')]
    .find(g => { const r = g.closest('.srow'); return r && /local dns/i.test(rowLabelOf(r)); });
  if (!group) return;
  const cur = settingGet('localDns');
  group.querySelectorAll('.pchip').forEach(c => {
    const n = c.textContent.trim();
    const on = (n === 'System' && !cur) || (n === 'Google' && cur === '8.8.8.8') || (n === 'Cloudflare' && cur === '1.1.1.1');
    c.classList.toggle('sel', on); c.classList.remove('fill');
  });
}
function wireSettingsPage() {
  // BUILD 2047 (item 4): wireEngineSection is NOT called here any
  // more — see wireControls. Calling it here rebuilt the engine
  // section after wireToggles and killed its toggle bindings.
  /* --- fieldboxes, bound by their row labels (task 3: not just the first) --- */
  document.querySelectorAll('#app .fieldbox').forEach(fb => {
    const row = fb.closest('.srow');
    const label = row ? rowLabelOf(row) : '';
    if (/remote dns/i.test(label)) {
      bindFieldbox(fb, () => settingGet('remoteDns'), async v => {
        await persistSetting('remoteDns', v);
        if (settingGet('dnsPreset') !== 'custom') await persistSetting('dnsPreset', 'custom');
        markDnsPresetSelection();
      });
    } else if (/local dns/i.test(label)) {
      bindFieldbox(fb, () => settingGet('localDns'), async v => {
        await persistSetting('localDns', v);
        markLocalDnsSelection();
      });
    } else if (/fallback dns/i.test(label)) {
      disableWithReason(fb, 'Not consumed separately: the config builder already appends Local DNS as the additional resolver.');
    }
  });
  /* --- chip groups --- */
  document.querySelectorAll('#app .pchips').forEach(group => {
    if (group.closest('.engine-section')) return;
    const row = group.closest('.srow');
    const rowLabel = row ? rowLabelOf(row) : '';
    const names = [...group.querySelectorAll('.pchip')].map(c => c.textContent.trim()).filter(Boolean);
    if (names.includes('Shecan')) {
      wireChipGroup(group, async name => {
        if (name === 'Custom') {
          await persistSetting('dnsPreset', 'custom');
          const i = fieldboxInput(/remote dns/i);
          if (i) i.focus();
          markDnsPresetSelection();
          return;
        }
        if (name === 'Global') {
          await persistSetting('dnsPreset', 'google');
          await persistSetting('remoteDns', DNS_PRESET_URLS.Global);
        } else if (DNS_PRESET_URLS[name]) {
          // The Iranian catalogue resolves through dnsPreset:'custom'
          // + remoteDns (profiles.js bakes in only google/cloudflare).
          await persistSetting('dnsPreset', 'custom');
          await persistSetting('remoteDns', DNS_PRESET_URLS[name]);
        }
        const i = fieldboxInput(/remote dns/i);
        if (i) i.value = settingGet('remoteDns');
        markDnsPresetSelection();
      });
      markDnsPresetSelection();
    } else if (/transport/i.test(rowLabel)) {
      const cur = settingGet('dnsTransport');
      group.querySelectorAll('.pchip').forEach(chip => {
        const n = chip.textContent.trim();
        chip.classList.toggle('sel', (n === 'DoH' && cur === 'doh') || (n === 'TCP' && (cur === 'tcp' || cur === 'udp')));
        chip.classList.remove('fill');
        if (n === 'DoH' || n === 'TCP') {
          chip.style.cursor = 'pointer';
          chip.onclick = async () => { selectChip(group, chip); await persistSetting('dnsTransport', n === 'DoH' ? 'doh' : 'tcp'); };
        } else {
          disableWithReason(chip, n + ' is not a transport the DNS resolver can emit — profiles.js resolveDnsServers supports DoH, UDP and TCP only.');
        }
      });
    } else if (/local dns/i.test(rowLabel)) {
      wireChipGroup(group, async name => {
        const v = name === 'Google' ? '8.8.8.8' : name === 'Cloudflare' ? '1.1.1.1' : '';
        await persistSetting('localDns', v);
        const i = fieldboxInput(/local dns/i);
        if (i) i.value = v;
        markLocalDnsSelection();
      });
      markLocalDnsSelection();
    } else if (names.some(n => n in ROUTING_PRESETS)) {
      const cur = settingGet('routingPreset');
      group.querySelectorAll('.pchip').forEach(c => {
        c.classList.toggle('sel', ROUTING_PRESETS[c.textContent.trim()] === cur);
        c.classList.remove('fill');
      });
      wireChipGroup(group, async name => { if (ROUTING_PRESETS[name]) await persistSetting('routingPreset', ROUTING_PRESETS[name]); });
    } else if (/capture mode/i.test(rowLabel)) {
      const isTun = settingGet('tunMode') !== false;
      group.querySelectorAll('.pchip').forEach(c =>
        c.classList.toggle('sel', /tun/i.test(c.textContent) === isTun));
      wireChipGroup(group, async name => {
        const tun = /tun/i.test(name);
        await persistSetting('tunMode', tun);
        // BUILD 2048 (scan F-15e): Proxy mode only stops the TUN
        // bridge from rising — Ember's SOCKS stays up for apps
        // configured to use it. It does NOT set the Windows
        // system proxy (no WinINET setter exists in this build;
        // that is a named follow-up). The old system-proxy write
        // here claimed exactly that effect and nothing ever
        // consumed the key, so the write is gone.
      });
    } else {
      group.querySelectorAll('.pchip').forEach(c => disableWithReason(c, 'This chip group is not bound to a setting in this build.'));
    }
  });
  /* --- chevron .val rows, per card --- */
  document.querySelectorAll('#app .srow').forEach(row => {
    if (row.closest('.engine-section')) return; // wired by wireEngineSection
    const card = cardTitleOf(row);
    if (card === 'RegionHop' || card === 'DPI Lab' || card === 'Logs') return; // dedicated wiring below
    const label = rowLabelOf(row);
    const l = label.toLowerCase();
    const val = row.querySelector('.val');
    if (!val || val.querySelector('.tgl') || val.querySelector('.pchip') || val.querySelector('.fieldbox') || val.querySelector('input')) return;
    const dis = r => disableWithReason(val, r);
    // FIX-ROUND3: go() binds BOTH the .val control and the whole
    // row to fn — the row is the natural click target. The val's
    // click stops propagation and the row handler ignores
    // val-origin clicks, so fn runs exactly once per click.
    // dis() rows deliberately get NO row action (their .val
    // carries the reason tooltip only).
    const go = fn => {
      val.style.cursor = 'pointer'; row.style.cursor = 'pointer';
      const run = () => { Promise.resolve().then(fn).catch(e => showSvcError(e)); };
      val.onclick = e => { if (e && e.stopPropagation) e.stopPropagation(); run(); };
      row.onclick = e => {
        if (e && e.target && e.target.closest && e.target.closest('.val')) return;
        run();
      };
    };
    if (/language/.test(l)) dis('English only in this build — the whole app is English by the owner\u2019s ruling.');
    else if (/check for updates/.test(l)) go(checkUpdate);
    else if (/update channel/.test(l)) dis('Only the stable channel exists: the updater reads the GitHub releases list for the newest Windows build.');
    else if (/per-app routing/.test(l)) dis('Android-only concept — no Windows equivalent, as the row itself says.');
    else if (/launcher shortcuts/.test(l)) {
      // UI-S-B2 task 9: the global shortcut toggle — main registers
      // Ctrl+Alt+E (applyShortcut runs on every settings save too).
      const t = makeToggle(val, 'globalShortcut');
      const orig = t.onclick;
      // FIX-ROUND3: makeToggle already bound the whole row to
      // t.onclick AT CLICK TIME, so this wrap (with the
      // applyShortcut follow-up) is what row clicks run too.
      t.onclick = async () => { await orig(); if (window.ember.applyShortcut) await window.ember.applyShortcut(settingGet('globalShortcut') === true).catch(() => {}); };
    }
    else if (/tunnel mtu/.test(l)) dis('No MTU consumer exists: Xray has no MTU knob and the host tun.start contract carries no MTU field.');
    else if (/fallback chain/.test(l)) dis('No fallback-chain engine exists on Windows yet.');
    else if (/custom chains/.test(l)) dis('Arbitrary custom chains are not implemented on Windows yet — the only chain that exists is the fixed ByeDPI desync hop (Advanced card).');
    else if (/leak test/.test(l)) dis('The leak test is not implemented on Windows yet — no probe is wired.');
    else if (/filtering probe/.test(l)) dis('The filtering probe is not implemented on Windows yet.');
    else if (/logs/.test(l) && card === 'Automation & diagnostics') go(() => { location.hash = '#/logs'; });
    else if (/app lock/.test(l)) { /* wired by wireAppLockRows below */ }
    else if (/sync via github/.test(l)) dis('GitHub sync is not implemented on Windows yet.');
    else if (/settings vault/.test(l)) { /* static status text, not a control */ }
    else if (/battery usage report/.test(l)) dis('Battery reporting is an Android concept; no Windows consumer exists.');
    else if (/dns group/.test(l)) dis('Per-group DNS rules are not consumed by the config builder in this build.');
    else if (/local socks port/.test(l)) dis('The SOCKS port is pinned to 10808 in this build — the TUN bridge and core verification use the same port.');
    else if (/local http port/.test(l)) dis('The config builder emits no HTTP inbound in this build.');
    else if (/domain strategy/.test(l)) {
      val.textContent = settingGet('domainStrategy') + ' ›';
      val.style.cursor = 'pointer';
      const cycleDomainStrategy = async () => {
        const cur = settingGet('domainStrategy');
        const next = DOMAIN_STRATEGIES[(DOMAIN_STRATEGIES.indexOf(cur) + 1) % DOMAIN_STRATEGIES.length];
        await persistSetting('domainStrategy', next);
        val.textContent = next + ' ›';
      };
      val.onclick = async e => { if (e && e.stopPropagation) e.stopPropagation(); await cycleDomainStrategy(); };
      // FIX-ROUND3: this row has its own inline handler (not go) —
      // give it the same whole-row binding.
      bindSrowValRow(row, val, () => { cycleDomainStrategy().catch(e => showSvcError(e)); });
    }
    else if (/custom rules/.test(l)) dis('No custom-rules editor on Windows yet.');
    else if (/direct domains|direct ips|blocked domains|proxied domains/.test(l)) dis('No rules editor on Windows yet — the routing presets above are what the builder consumes.');
    else if (/fragment packets|fragment length|fragment interval/.test(l)) dis('Fragmentation is not emitted by the Xray config builder in this build.');
    else if (/byedpi strategy/.test(l)) go(() => gotoSettingsCard('DPI Lab'));
    else if (/mux concurrency/.test(l)) dis('Mux is not emitted by the config builder in this build.');
    else if (/sudoku/.test(l)) dis('sudokubox runs Sudoku protocol profiles from Servers; it has no standalone settings surface.');
    else if (/gecko packet sizes/.test(l)) dis('Hysteria2 packet-size shaping is not consumed on Windows yet.');
    else if (/sni spoof rules/.test(l)) dis('SNI spoofing rules are not consumed by the config builder in this build.');
    else if (/excluded exit countries/.test(l)) dis('Exit-country exclusion is not consumed by any dialer on Windows yet.');
    else if (/fallback groups/.test(l)) dis('Fallback groups are not implemented on Windows yet.');
    else if (/test all parallelism/.test(l)) dis('Ping-all runs sequentially in this build.');
    else if (/delay test timeout/.test(l)) dis('The ping timeout is fixed at 3 s in this build.');
    else if (/health test interval/.test(l)) dis('Scheduled health tests are not implemented on Windows yet.');
    else if (/reconnect delay|reconnect attempts/.test(l)) dis('Auto-reconnect is not implemented on Windows yet.');
    else if (/routing by network type/.test(l)) dis('Android concept — Windows has no per-network-type routing here.');
    else if (/^regionhop$/.test(l)) go(() => gotoSettingsCard('RegionHop'));
    else if (/urnetwork source/.test(l)) go(() => { location.hash = '#/urnetwork'; });
    else if (/^username$/.test(l)) {
      val.textContent = (settingGet('lanAuthUser') || 'Not set') + ' ›';
      go(async () => {
        const u = await emberPrompt('LAN proxy username:', settingGet('lanAuthUser') || '');
        if (u == null) return;
        await persistSetting('lanAuthUser', u.trim());
        val.textContent = (u.trim() || 'Not set') + ' ›';
        showSvcNote('LAN username saved — applies on the next V2Ray connect (with LAN sharing on).');
      });
    }
    else if (/^password$/.test(l)) {
      window.ember.secrets.has('lanAuthPass').then(h => { val.textContent = h ? 'Set ›' : 'Not set ›'; }).catch(() => {});
      go(async () => {
        const p = await emberPrompt('LAN proxy password (stored only in the encrypted vault):', '', 'password');
        if (p == null) return;
        await window.ember.secrets.set('lanAuthPass', p);
        val.textContent = p ? 'Set ›' : 'Not set ›';
        showSvcNote('LAN password ' + (p ? 'saved to the vault' : 'cleared') + ' — applies on the next V2Ray connect.');
      });
    }
    else if (/browser port/.test(l)) dis('No browser-port inbound exists in this build.');
    else if (/^subscriptions$/.test(l)) go(() => { location.hash = '#/servers'; });
    else if (/subscription refresh interval/.test(l)) {
      // UI-S-B2 task 5: cycle 6/12/24/48 h (settings.subRefreshHours).
      const opts = [6, 12, 24, 48];
      val.textContent = (settingGet('subRefreshHours') || 24) + ' h ›';
      val.style.cursor = 'pointer';
      const cycleSubRefresh = async () => {
        const cur = Number(settingGet('subRefreshHours') || 24);
        const next = opts[(opts.indexOf(cur) + 1) % opts.length] || 24;
        await persistSetting('subRefreshHours', next);
        val.textContent = next + ' h ›';
        showSvcNote('Subscription refresh interval: ' + next + ' h (used by the on-launch refresh).');
      };
      val.onclick = async e => { if (e && e.stopPropagation) e.stopPropagation(); await cycleSubRefresh(); };
      // FIX-ROUND3: inline val handler — same whole-row binding.
      bindSrowValRow(row, val, () => { cycleSubRefresh().catch(e => showSvcError(e)); });
    }
    else if (/regenerate device id/.test(l)) {
      // UI-S-B2 task 5: mint a fresh random UUID into settings.hwid.
      go(async () => {
        const id = (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
          const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        }));
        await persistSetting('hwid', id);
        showSvcNote('Device ID regenerated — new subscriptions will inherit it; existing ones keep their own.');
        render();
      });
    }
    else if (/device id/.test(l)) {
      // UI-S-B2 task 5: the global HWID (default x-hwid for new
      // subscriptions; sent only via a subscription's own hwid).
      val.textContent = (settingGet('hwid') || 'Not set') + ' ›';
      go(async () => {
        const v = await emberPrompt('Device ID (HWID) — the default for new subscriptions, sent as the x-hwid header when a subscription carries it:', settingGet('hwid') || '');
        if (v == null) return;
        await persistSetting('hwid', v.trim());
        val.textContent = (v.trim() || 'Not set') + ' ›';
      });
    }
    else if (/back up v2ray data/.test(l)) go(exportBackup);
    else if (/restore v2ray data/.test(l)) go(importBackup);
    else if (/ember backup/.test(l)) go(exportBackup);
    else if (/backup & restore/.test(l)) {
      val.style.cursor = 'pointer';
      const openBackupMenu = () => showMenu(val, [
        { label: 'Export backup…', fn: () => { exportBackup().catch(e => showSvcError(e)); } },
        { label: 'Import backup…', fn: () => { importBackup().catch(e => showSvcError(e)); } },
      ]);
      val.onclick = e => { if (e && e.stopPropagation) e.stopPropagation(); openBackupMenu(); };
      // FIX-ROUND3: inline val handler — the whole row opens the
      // same menu (still anchored to .val).
      bindSrowValRow(row, val, openBackupMenu);
    }
    else if (/traffic history|traffic chart/.test(l)) dis('Per-config traffic counters are live on the Servers page (polled from the connected core); a history chart is not drawn on Windows yet.');
    else if (/smart group rules/.test(l)) dis('Smart groups are not implemented on Windows yet.');
    else if (/provider dns for servers/.test(l)) dis('Server addresses are resolved by the core; no separate provider-DNS setting is consumed.');
    else if (/run ping sweep/.test(l)) go(async () => { await pingAllProfiles(); showSvcNote('Ping sweep done — results are on the Servers page.'); });
    else if (/stall failover window/.test(l)) dis('Stall failover is an Android feature; it does not exist on Windows yet.');
    else if (/scheduled test interval/.test(l)) dis('Scheduled tests are not implemented on Windows yet.');
    else if (/quarantine/.test(l)) {
      // BUILD 2047 (item 4): this row was mis-bound as the
      // sweepAutoCut TOGGLE (UI-S-B2 task 4) — a row labelled
      // "Quarantine list" flipped an invisible setting instead
      // of opening the list. The list itself is real: quarantined
      // configs are badged on the Servers page and restorable
      // from each config's ⋮ menu, so the row goes there.
      // (settings.sweepAutoCut is still consumed by
      // pingAllProfiles; it simply has no Settings toggle now —
      // a wrong-labelled toggle is worse than none.)
      go(() => { location.hash = '#/servers'; showSvcNote('Quarantined configs are badged on the Servers page — restore one from its ⋮ menu.'); });
    }
    else if (/sweep cut threshold|sweep threshold/.test(l)) {
      // UI-S-B2 task 4: cycle 2..5 failed sweeps (settings.sweepThreshold).
      val.textContent = (settingGet('sweepThreshold') || 3) + ' failures ›';
      val.style.cursor = 'pointer';
      const cycleSweepThreshold = async () => {
        const cur = Number(settingGet('sweepThreshold') || 3);
        const next = cur >= 5 ? 2 : cur + 1;
        await persistSetting('sweepThreshold', next);
        val.textContent = next + ' failures ›';
      };
      val.onclick = async e => { if (e && e.stopPropagation) e.stopPropagation(); await cycleSweepThreshold(); };
      // FIX-ROUND3: inline val handler — same whole-row binding.
      bindSrowValRow(row, val, () => { cycleSweepThreshold().catch(e => showSvcError(e)); });
    }
    else if (/run sni scan/.test(l)) {
      // BUILD 2047 (item 11): the real scan is the DPI Lab's
      // strategy scan (Senpai) — this row opens that card.
      go(() => gotoSettingsCard('DPI Lab'));
    }
    else if (/guided diagnosis/.test(l)) dis('The diagnosis ladder is not implemented on Windows yet.');
    else if (/ralysnd ember for windows/.test(l)) { if (meta.version) val.textContent = meta.version; }
    else if (/built by/.test(l)) dis('Nothing to open here.');
    else if (/licences/.test(l)) dis('The licence list is not bundled in this build.');
    else if (/diagnostics/.test(l)) dis('No guided diagnostics ladder exists on Windows yet — the diagnostics that do exist are the Logs page and the problem report (Automation & diagnostics card).');
    else if (val.querySelector('.chev') || /›/.test(val.textContent)) dis('Nothing to open here in this build.');
  });
  /* --- dedicated cards --- */
  const logsCard = findCard('Logs');
  if (logsCard) logsCard.querySelectorAll('.val').forEach(v => {
    v.style.cursor = 'pointer';
    v.onclick = e => { if (e && e.stopPropagation) e.stopPropagation(); location.hash = '#/logs'; };
    // FIX-ROUND3: the whole Logs-card row navigates, not just .val.
    bindSrowValRow(v.closest('.srow'), v, () => { location.hash = '#/logs'; });
  });
  const rhCard = findCard('RegionHop');
  if (rhCard) wireRegionHopCard(rhCard).catch(() => {});
  const dpiCard = findCard('DPI Lab');
  if (dpiCard) wireDpiLabCard(dpiCard);
  wireAppLockRows().catch(() => {});
  // "Send problem report" (UI-S-B2 task 6) — builds the secret-free
  // report and saves it via the main-process save dialog.
  document.querySelectorAll('#app .sendbtn').forEach(b => {
    b.style.cursor = 'pointer';
    b.onclick = () => { saveProblemReport().catch(e => showSvcError(e)); };
  });
}

/* ---------- problem report (UI-S-B2 task 6) ----------
 * Secret exclusion is structural: the report carries the app
 * version, a host snapshot (this app process, plus the live
 * engine words the renderer itself holds), per-engine state words, the
 * selected profile's NAME + PROTOCOL ONLY (never its link,
 * address credentials, params or keys), settings keys with values
 * EXCLUDING anything secret (vault contents are never read here;
 * lanAuthUser is a username, the password is vault-only and never
 * included), and the logs.
 * BUILD 2056 (WS-C): the logs are COMPLETE problem capture —
 * PER-SOURCE sections (C1), the shell/service log FIRST via the
 * read-only shell.logTail verb (C2), each section printing its
 * retained problem-class lines before its access-capped general
 * tail (C3). The 2055 shape — every source merged into one pool
 * and sliced to the last 200 — let xray access spam evict every
 * decisive line from the owner's own report; it is gone. */
const REPORT_SECRET_KEY_RE = /pass|secret|token|key|hwid/i;
/* BUILD 2056 (WS-C, C3): one report log section — a "Problems"
 * block first (the source's problem-class lines, retained
 * separately so access spam cannot evict them), then a "Recent
 * lines" block (the general tail, access class capped). Entries
 * are renderer {ts, line} objects or plain host strings (the
 * service.log tail's lines bear their own ISO prefix). */
function reportLogLineText(e) {
  if (typeof e === 'string') return e;
  return new Date(e.ts).toISOString() + '  ' + e.line;
}
function pushReportLogSection(lines, title, problems, recent) {
  lines.push('--- ' + title + ' ---');
  lines.push('Problems:');
  if (problems.length) for (const e of problems) lines.push('  ' + reportLogLineText(e));
  else lines.push('  (none)');
  lines.push('Recent lines:');
  if (recent.length) for (const e of recent) lines.push('  ' + reportLogLineText(e));
  else lines.push('  (none)');
  lines.push('');
}
async function buildProblemReport() {
  const lines = [];
  lines.push('Ralysnd Ember — problem report');
  lines.push('Generated: ' + new Date().toISOString());
  lines.push('App version: ' + (meta.version || 'unknown') + ' · platform: ' + (meta.platform || 'unknown'));
  lines.push('');
  /* BUILD 2050 SCAN R2-02: there is no service whose state this
   * could report — in 2049 a service.state event fed the
   * renderer's last-service-state global; the 2050 host emits no such event, so
   * the old line painted 'Service: unknown' forever. The host
   * truth, derived from the state surface the renderer actually
   * holds: the host IS this app process (this report is built
   * inside it), and the engines not currently idle are named
   * from engineState's own words (full words listed below). */
  const notIdle = ENGINES.filter(e => engineState.get(e) !== 'Idle');
  lines.push('Ember host: this app process; engines not idle: ' +
    (notIdle.length ? notIdle.join(', ') : 'none'));
  lines.push('');
  lines.push('Engines:');
  for (const e of ENGINES) lines.push('  ' + e + ': ' + engineState.get(e));
  lines.push('');
  const p = selectedProfile();
  lines.push('Selected profile: ' + (p ? (p.name + ' (' + (p.protocol || '?') + ')') : 'none'));
  lines.push('');
  lines.push('Settings:');
  const s = store.settings || {};
  for (const k of Object.keys(s).sort()) {
    if (REPORT_SECRET_KEY_RE.test(k)) { lines.push('  ' + k + ': [excluded]'); continue; }
    lines.push('  ' + k + ': ' + JSON.stringify(s[k]));
  }
  lines.push('');
  lines.push('Logs (per source):');
  lines.push('');
  /* BUILD 2056 (WS-C, C2): the shell / service log FIRST — the
   * shell's own decisive lines (shell.log writes, host records)
   * live only in service.log and never entered the 2055 report
   * at all. A failed tail read degrades to a named line in this
   * section, never a failed report. */
  let shellTail = null, shellTailError = null;
  try { shellTail = await window.ember.call('shell.logTail', {}); }
  catch (e) { shellTailError = e; }
  if (shellTail && !shellTail.error) {
    pushReportLogSection(lines, 'Shell / service log', shellTail.problems || [], shellTail.recent || []);
  } else {
    lines.push('--- Shell / service log ---');
    lines.push('  (the service log could not be read: ' +
      ((shellTail && shellTail.error) ||
        (shellTailError && shellTailError.message) || 'no answer from the host') + ')');
    lines.push('');
  }
  /* C1: one section per engine log source present — built from
   * LogsController's per-source buffers, never merged-then-sliced. */
  const logKeys = LOGS.keys();
  if (!logKeys.length) lines.push('  (no engine log lines received this session)');
  for (const k of logKeys) {
    pushReportLogSection(lines, k, LOGS.problemLines(k), LOGS.recentLines(k));
  }
  return lines.join('\n');
}
async function saveProblemReport() {
  if (!window.ember.saveTextFile) throw new Error('saveTextFile bridge unavailable.');
  const r = await window.ember.saveTextFile('ember-problem-report.txt', await buildProblemReport());
  if (!r || r.cancelled) return;
  if (!r.ok) throw new Error(r.error || 'Saving the problem report failed.');
  showSvcNote('Problem report saved to ' + r.path + '.');
}
/* Daily report (task 6): when dailyProblemReport is on, at boot
 * write today's report via ember:saveDailyReport once per date
 * (store.lastDailyReportDate is the bookkeeping). */
async function maybeDailyReport() {
  if (settingGet('dailyProblemReport') !== true) return;
  if (!window.ember.saveDailyReport) return;
  const today = new Date().toISOString().slice(0, 10);
  if (store.lastDailyReportDate === today) return;
  const r = await window.ember.saveDailyReport(today, await buildProblemReport()).catch(() => null);
  if (r && r.ok) {
    store.lastDailyReportDate = today;
    await window.ember.store.set('lastDailyReportDate', today);
  }
}

function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}
/* ---------- speed test (UI-S-B2 task 3a) ----------
 * For the CONNECTED v2ray config: measure through its live SOCKS
 * port directly. For any other v2ray profile: a start–stop cycle —
 * build its config on the dedicated scratch SOCKS port, start xray
 * under the scratch proc name 'xray-speedtest' via the service,
 * wait for the port, measure, and ALWAYS stop in a finally. The
 * download runs in main (net:speedTest) through the session proxy. */
const SPEED_TEST_URL = 'https://speed.cloudflare.com/__down?bytes=2000000';
/* BUILD 2047 (item 6): the scratch port was 10811 — Psiphon's
 * SOCKS port (ENGINE_CFG.psiphon), so a speed test could collide
 * with a live Psiphon session (the owner's 2046 log shows the
 * scratch xray dying silently). 10809 is dedicated to the speed
 * test: every other port in the shell is taken by 10808 (V2Ray),
 * 10810 (Mozilla), 10811 (Psiphon), 10812 (usque), 11811
 * (Psiphon HTTP), 20810 (aether), 20862 (sing-box), 20864
 * (ciadpi), 10820 (Mozilla dashboard) and 49201 (Xray metrics) —
 * 10809 is none of them. */
const SPEED_TEST_PORT = 10809;
async function speedTestProfile(p) {
  if (!window.ember.speedTest) throw new Error('speedTest bridge unavailable.');
  const live = liveProfileSession(p);
  if (live) {
    const port = (live.ctrl && live.ctrl.cfg && live.ctrl.cfg.socksPort) || settingGet('socksPort');
    return window.ember.speedTest({ socksPort: port, url: SPEED_TEST_URL });
  }
  if (!['vless', 'vmess', 'trojan', 'ss', 'socks'].includes(p.protocol)) {
    throw new Error('Speed test runs on the Xray engine — "' + p.name + '" (' + p.protocol + ') cannot be speed-tested.');
  }
  const { exePath } = window.EmberControllers;
  const cfg = EP.buildXrayConfig(p, {
    socksPort: SPEED_TEST_PORT,
    remoteDns: settingGet('remoteDns'), domainStrategy: settingGet('domainStrategy'),
    routingPreset: settingGet('routingPreset'), sniffing: settingGet('sniffing'),
    fakeDns: settingGet('fakeDns'), dnsPreset: settingGet('dnsPreset'),
    dnsTransport: settingGet('dnsTransport'), localDns: settingGet('localDns'),
    listenAddress: settingGet('listenAddress'), trafficAccounting: false,
  });
  const name = 'xray-speedtest';
  try {
    await window.ember.call('proc.start', { name, exe: exePath('xray', 'xray.exe'),
      args: ['run', '-config', 'stdin:'], stdin: true });
    await window.EmberControllers.feedConfig(name, JSON.stringify(cfg, null, 1));
    await window.EmberControllers.waitSocksAnswer(SPEED_TEST_PORT, 15000);
    return await window.ember.speedTest({ socksPort: SPEED_TEST_PORT, url: SPEED_TEST_URL });
  } finally {
    try { await window.ember.call('proc.stop', { name }); } catch {}
  }
}
/* ---------- DNS ping (per-config, Android 2149 discipline) ----------
 * Reference logic (src2 xray_controller.testDnsPings, the proven
 * host): a config's DNS servers are probed THROUGH that config —
 * when the config IS the live one, the probes ride the live
 * tunnel's own SOCKS; otherwise they ride a THROWAWAY instance
 * of the config (the testSpeed discipline above — the active
 * connection is never disturbed), and the scratch core is always
 * stopped in a finally. The pre-2048 Windows shape instead
 * DISABLED the button for every non-connected config; the
 * enumeration's "connect first" reason was therefore only half
 * the proven behaviour. Non-Xray profiles have no scratch
 * instance to ride, so for them (when not live) the inspector
 * keeps the button disabled with the true reason. */
async function dnsPingProfile(p, dnsChain) {
  if (!window.ember.dnsProbe) throw new Error('DNS ping bridge unavailable.');
  const dnsServer = (dnsChain || []).find(s => /^\d{1,3}(\.\d{1,3}){3}$/.test(s)) || '8.8.8.8';
  const live = liveProfileSession(p);
  if (live) {
    const port = (live.ctrl && live.ctrl.cfg && live.ctrl.cfg.socksPort) || settingGet('socksPort');
    const r = await window.ember.dnsProbe({ socksHost: '127.0.0.1', socksPort: port, dnsServer })
      .catch(e => ({ ok: false, error: String(e.message || e) }));
    return { r, dnsServer };
  }
  if (!['vless', 'vmess', 'trojan', 'ss', 'socks'].includes(p.protocol)) {
    throw new Error('"' + p.name + '" (' + p.protocol + ') has no Xray scratch instance to probe through — connect it first.');
  }
  const { exePath } = window.EmberControllers;
  const cfg = EP.buildXrayConfig(p, {
    socksPort: SPEED_TEST_PORT,
    remoteDns: settingGet('remoteDns'), domainStrategy: settingGet('domainStrategy'),
    routingPreset: settingGet('routingPreset'), sniffing: settingGet('sniffing'),
    fakeDns: settingGet('fakeDns'), dnsPreset: settingGet('dnsPreset'),
    dnsTransport: settingGet('dnsTransport'), localDns: settingGet('localDns'),
    listenAddress: settingGet('listenAddress'), trafficAccounting: false,
  });
  const name = 'xray-speedtest';
  try {
    await window.ember.call('proc.start', { name, exe: exePath('xray', 'xray.exe'),
      args: ['run', '-config', 'stdin:'], stdin: true });
    await window.EmberControllers.feedConfig(name, JSON.stringify(cfg, null, 1));
    await window.EmberControllers.waitSocksAnswer(SPEED_TEST_PORT, 15000);
    const r = await window.ember.dnsProbe({ socksHost: '127.0.0.1', socksPort: SPEED_TEST_PORT, dnsServer })
      .catch(e => ({ ok: false, error: String(e.message || e) }));
    return { r, dnsServer };
  } finally {
    try { await window.ember.call('proc.stop', { name }); } catch {}
  }
}
function speedResultText(r) {
  if (!r) return 'Speed test failed.';
  if (!r.ok) return 'Speed test failed: ' + (r.error || 'unknown error');
  return 'Speed: ' + r.mbps.toFixed(2) + ' Mbps · ' + fmtBytes(r.bytes) + ' in ' + (r.ms / 1000).toFixed(1) + ' s';
}

/* ---------- Servers page (B-3/H-5) ---------- */
const PROTO_LABEL = { vless: 'VLESS', vmess: 'VMess', trojan: 'Trojan', ss: 'Shadowsocks', wireguard: 'WireGuard', openvpn: 'OpenVPN', hysteria2: 'Hysteria2' };
const CHIP_TO_PROTO = { 'All': 'all', 'VLESS': 'vless', 'VMess': 'vmess', 'Trojan': 'trojan', 'Shadowsocks': 'ss', 'WireGuard': 'wireguard', 'Hysteria2': 'hysteria2' };
function protoGlyph(p) { return (PROTO_LABEL[p.protocol] || p.protocol || '??').slice(0, 2).toUpperCase(); }
function renderServersPage() {
  const list = document.querySelector('.srvlist');
  if (!list) return;
  const profiles = store.profiles || [];
  list.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'growhead';
  head.innerHTML = `<div><span class="micro">My configs</span><div class="ds">${profiles.length} config(s) stored on this device</div></div>`;
  list.appendChild(head);
  let shown = 0;
  for (const p of profiles) {
    if (serversFilter !== 'all' && p.protocol !== serversFilter) continue;
    if (serversQuery && !(p.name + ' ' + p.address + ' ' + p.protocol).toLowerCase().includes(serversQuery)) continue;
    shown++;
    const row = document.createElement('div');
    row.className = 'srvrow' + (p.id === store.selectedProfileId ? ' sel' : '');
    const pingTxt = p.ping != null ? `${p.ping} ms<small>${p.ping < 150 ? 'healthy' : p.ping < 400 ? 'ok' : 'slow'}</small>` : '— ms<small>untested</small>';
    const pingColor = p.ping == null ? 'var(--faint)' : p.ping < 150 ? 'var(--green)' : p.ping < 400 ? 'var(--amber)' : 'var(--red)';
    const insecure = p.protocol === 'ss' || p.security === 'none';
    const trafficTxt = ((p.upBytes || 0) + (p.downBytes || 0)) > 0
      ? ' · ↓ ' + fmtBytes(p.downBytes || 0) + ' ↑ ' + fmtBytes(p.upBytes || 0) : '';
    row.innerHTML = `<div class="flagc">${esc(protoGlyph(p))}</div>
      <div class="grow"><div class="nm">${esc(p.name)}</div>
      <div class="meta">${esc(PROTO_LABEL[p.protocol] || p.protocol)} · ${esc(p.security || '')} · ${esc(p.address)}:${p.port}${trafficTxt}</div>
      ${insecure ? '<span class="badge-ns">Not secure — unencrypted</span>' : ''}
      ${p.quarantined ? '<span class="badge-ns">QUARANTINED — ping sweep cut (restore via ⋮)</span>' : ''}</div>
      <div class="pingc" style="color:${pingColor}">${pingTxt}</div>
      <span class="kebab" title="Rename / delete">⋮</span>`;
    row.style.cursor = 'pointer';
    row.onclick = async () => {
      store.selectedProfileId = p.id;
      await window.ember.store.set('selectedProfileId', p.id);
      renderServersPage();
    };
    const kebab = row.querySelector('.kebab');
    kebab.onclick = ev => {
      ev.stopPropagation();
      showMenu(kebab, [
        ...(p.quarantined ? [{ label: 'Restore from quarantine', fn: async () => {
            p.quarantined = false; p.failStreak = 0;
            await persistProfiles(); renderServersPage();
            showSvcNote('"' + p.name + '" restored from quarantine.');
          } }] : []),
        { label: 'Reset traffic', fn: async () => {
            p.upBytes = 0; p.downBytes = 0;
            await persistProfiles(); renderServersPage();
          } },
        { label: 'Rename', fn: async () => {
            const name = await emberPrompt('Rename profile', p.name);
            if (!name || !name.trim()) return;
            p.name = name.trim();
            await persistProfiles(); renderServersPage();
          } },
        { label: 'Delete', fn: async () => {
            if (!(await emberConfirm('Delete "' + p.name + '"?'))) return;
            store.profiles = (store.profiles || []).filter(x => x.id !== p.id);
            if (store.selectedProfileId === p.id) {
              store.selectedProfileId = store.profiles.length ? store.profiles[0].id : null;
              await window.ember.store.set('selectedProfileId', store.selectedProfileId);
            }
            await persistProfiles(); renderServersPage();
          } },
      ]);
    };
    list.appendChild(row);
  }
  if (!shown) {
    const empty = document.createElement('div');
    empty.className = 'srvrow';
    empty.innerHTML = '<div class="grow"><div class="nm">No configs yet</div><div class="meta">Use Import above — paste a link, import a .conf / .ovpn file, or add a subscription.</div></div>';
    list.appendChild(empty);
  }
  renderInspector();
}
/* BUILD 2048 (scan F-17 remainder): the ACTUAL live session for a
 * profile, or null. The Servers inspector's DNS-ping gating (and
 * the speed test's already-connected shortcut) used to key off
 * trafficSession ONLY — but trafficSession exists solely for
 * sessions THIS shell started. A boot-ADOPTED session
 * (controllers.reconcile proves it, stamps the engine word
 * Connected and sets its controller running — no trafficSession)
 * was misread as "not connected": DNS ping stayed disabled for
 * the very config carrying the tunnel, and sing-box sessions
 * (whose word lives on the 'v2ray' face while the session is
 * owned by CTRLS.singbox) misfired the same way. The gating now
 * follows the live session itself: a trafficSession for this
 * profile, OR a proven/adopted session — this profile is the
 * selected one for its engine face, the face's word is a
 * connected word, and the session's controller reports running.
 * Returns { ctrl } — the session's controller, whose cfg carries
 * the live SOCKS port (sing-box: 20862, Xray faces: 10808). */
function liveProfileSession(p) {
  if (!p) return null;
  if (trafficSession && trafficSession.profileId === p.id) {
    return { ctrl: p.engine === 'singbox' ? CTRLS.singbox : (CTRLS[p.engine] || CTRLS.v2ray) };
  }
  const face = p.engine === 'singbox' ? 'v2ray' : (p.engine || 'v2ray');
  if (!isConnectedWord(engineState.get(face))) return null;
  const ctrl = p.engine === 'singbox' ? CTRLS.singbox : CTRLS[face];
  if (!ctrl || !ctrl.running) return null;
  const sel = p.engine === 'singbox' ? selectedProfile() : selectedProfileFor(face);
  if (!sel || sel.id !== p.id) return null;
  return { ctrl };
}
function renderInspector() {
  const insp = document.querySelector('.insp');
  if (!insp) return;
  const p = selectedProfile();
  if (!p) {
    insp.innerHTML = `<div class="micro" style="color:var(--faint)">Selected config</div>
      <div class="nm">No config selected</div>
      <div class="ds" style="margin-top:8px">Import a config with the toolbar — paste a link, import a file, or add a subscription.</div>`;
    return;
  }
  const dnsChain = EP.resolveDnsServers({
    dnsPreset: settingGet('dnsPreset'), dnsTransport: settingGet('dnsTransport'),
    remoteDns: settingGet('remoteDns'), localDns: settingGet('localDns'),
  });
  const liveSession = liveProfileSession(p);
  const isConnectedProfile = !!liveSession;
  insp.innerHTML = `<div class="micro" style="color:var(--faint)">Selected config</div>
    <div class="nm">${esc(p.name)}</div>
    <div class="heroping"><span class="n">${p.ping != null ? p.ping : '—'}</span><span class="ms">ms</span></div>
    <div class="health"><span class="d"></span>${p.ping != null ? 'TESTED · TCP PING' : 'UNTESTED'}${p.quarantined ? ' · QUARANTINED' : ''}</div>
    <div class="facts">
      <div class="fact"><span class="k">Protocol</span><span class="v">${esc(PROTO_LABEL[p.protocol] || p.protocol)} · ${esc(p.security || '')}</span></div>
      <div class="fact"><span class="k">Address</span><span class="v">${esc(p.address)} : ${p.port}</span></div>
      <div class="fact"><span class="k">Engine</span><span class="v">${esc(ENGINE_LABEL[p.engine] || p.engine || '')}</span></div>
      <div class="fact"><span class="k">Traffic</span><span class="v">↓ ${fmtBytes(p.downBytes || 0)} · ↑ ${fmtBytes(p.upBytes || 0)}</span></div>
      <div class="fact"><span class="k">DNS chain</span><span class="v">${esc(dnsChain.join(' → ') || '—')}</span></div>
    </div>
    <div class="ds" style="margin-top:6px">DNS chain is the app-wide chain this config will use (Settings → DNS).</div>
    <div class="connectbtn">${isConnectedWord(engineState.get(p.engine === 'singbox' ? 'v2ray' : (p.engine || 'v2ray'))) ? 'DISCONNECT' : 'CONNECT'}</div>
    <div class="diag"><div class="b" id="insp-ping">Ping</div><div class="b" id="insp-speed">Speed test</div></div>
    <div class="diag"><div class="b" id="insp-dnsping">DNS ping</div><div class="b" id="insp-reset">Reset traffic</div></div>
    <div class="ds" id="insp-diag-result" style="margin-top:8px"></div>`;
  const cb = insp.querySelector('.connectbtn');
  cb.style.cursor = 'pointer';
  cb.onclick = async () => {
    if (p.engine) { await window.ember.store.set('selectedEngine', p.engine); store.selectedEngine = p.engine; }
    toggleConnect(p.engine || 'v2ray');
  };
  const pingBtn = insp.querySelector('#insp-ping');
  pingBtn.style.cursor = 'pointer';
  pingBtn.onclick = async () => { await pingProfileInto(p, pingBtn); renderServersPage(); };
  const result = insp.querySelector('#insp-diag-result');
  const speedBtn = insp.querySelector('#insp-speed');
  speedBtn.style.cursor = 'pointer';
  speedBtn.onclick = async () => {
    speedBtn.textContent = 'Testing…';
    try { result.textContent = speedResultText(await speedTestProfile(p)); }
    catch (e) { result.textContent = 'Speed test failed: ' + (e.message || e); }
    speedBtn.textContent = 'Speed test';
  };
  const dnsBtn = insp.querySelector('#insp-dnsping');
  /* BUILD 2048 (F-17 remainder + Android 2149 discipline): enabled
   * whenever the probe can ride SOMETHING real — the live session
   * for this config (liveProfileSession, incl. adopted/sing-box),
   * or a throwaway Xray instance for an Xray-family config.
   * Disabled only when neither exists (a non-Xray config that is
   * not connected), with that exact reason. */
  const dnsPingable = isConnectedProfile || ['vless', 'vmess', 'trojan', 'ss', 'socks'].includes(p.protocol);
  if (!dnsPingable) {
    disableWithReason(dnsBtn, 'DNS ping probes through the live tunnel or a throwaway Xray instance — this config runs on another engine, so connect it first.');
  } else {
    dnsBtn.style.cursor = 'pointer';
    dnsBtn.onclick = async () => {
      dnsBtn.textContent = 'Probing…';
      try {
        const { r, dnsServer } = await dnsPingProfile(p, dnsChain);
        result.textContent = r.ok ? 'DNS ping (' + dnsServer + ' via this config): ' + r.ms + ' ms'
          : 'DNS ping failed: ' + (r.error || 'unknown error');
      } catch (e) { result.textContent = 'DNS ping failed: ' + (e.message || e); }
      dnsBtn.textContent = 'DNS ping';
    };
  }
  const resetBtn = insp.querySelector('#insp-reset');
  resetBtn.style.cursor = 'pointer';
  resetBtn.onclick = async () => {
    p.upBytes = 0; p.downBytes = 0;
    await persistProfiles(); renderServersPage();
  };
}
function wireServersPage() {
  renderServersPage();
  const search = document.querySelector('.search');
  if (search) {
    search.innerHTML = '<input id="srv-q" placeholder="Search servers" style="flex:1;background:none;border:none">';
    document.getElementById('srv-q').oninput = e => { serversQuery = e.target.value.toLowerCase(); renderServersPage(); };
  }
  document.querySelectorAll('.tbtn').forEach(b => {
    const label = b.textContent.trim();
    b.style.cursor = 'pointer';
    if (/import/i.test(label)) {
      b.onclick = () => showMenu(b, [
        { label: 'Paste link…', fn: async () => {
            const text = await emberPrompt('Paste one or more config links (vless://, vmess://, trojan://, ss://):');
            if (!text) return;
            try { showSvcNote(await importLinksText(text)); } catch (e) { showSvcError(e); }
          } },
        { label: 'Import file (.conf / .ovpn)…', fn: () => pickImportFile() },
        { label: 'QR image…', fn: () => pickQrImageFile() },
        { label: 'Add subscription…', fn: async () => {
            const url = await emberPrompt('Subscription URL:');
            if (!url) return;
            try { showSvcNote(await importSubscription(url.trim())); } catch (e) { showSvcError(e); }
          } },
      ]);
    } else if (/ping all/i.test(label)) {
      b.onclick = async () => { await pingAllProfiles(); renderServersPage(); };
    } else if (/speed test/i.test(label)) {
      b.onclick = async () => {
        const p = selectedProfile();
        if (!p) { showSvcError(new Error('No config selected to speed-test.')); return; }
        const old = b.textContent; b.textContent = 'Testing…';
        try { showSvcNote(speedResultText(await speedTestProfile(p))); }
        catch (e) { showSvcError(e); }
        b.textContent = old;
      };
    } else if (/edit dns/i.test(label)) {
      b.onclick = () => gotoSettingsCard('DNS');
    } else disableWithReason(b, 'No action is bound to this button in this build.');
  });
  document.querySelectorAll('.fchip').forEach(chip => {
    const key = CHIP_TO_PROTO[chip.textContent.trim()];
    chip.style.cursor = 'pointer';
    chip.onclick = () => {
      serversFilter = key || 'all';
      document.querySelectorAll('.fchip').forEach(c => c.classList.toggle('sel', c === chip));
      renderServersPage();
    };
  });
}

/* ---------- URnetwork SDK engine mode (UI-S-B2 task 10) ----------
 * The ur.* contract drives the REAL SDK engine: Best Available
 * connect + country picker, state from ur.status ONLY. The
 * account key comes from the vault under the SAME key names the
 * account form below has always used ('urnetwork:<id>') — it is
 * handed to ur.connect per call and never logged/stored by the
 * host. BUILD 2050 (B-UR decided): the backend is the host's
 * ur-manager driving bringyour's vendor CLI (host/ur-manager.js);
 * when the CLI is absent the status resolves available:false
 * with the honest reason, which the paint below surfaces
 * verbatim. Polling is bounded: a 4 s interval that lives only
 * while the URnetwork page is shown (cleared on every render) or
 * the SDK reports connected. Managed profiles stay below as the
 * fallback. */
let urPollTimer = null;
/* BUILD 2049 (Item 4, D-9c): while the SDK reports connecting
 * or connected, polling CONTINUES off-page (a bare render()
 * must not freeze the word at 'connecting'); it stops for
 * real once the state settles idle/failed, or when forced by
 * the section's own re-wire. */
let urLastState = '';
function stopUrPolling(force) {
  if (!force && (urLastState === 'connecting' || urLastState === 'connected')) return;
  if (urPollTimer) { urPollTimer.stop(); urPollTimer = null; }
}
async function wireUrEngineSection() {
  const rows = document.querySelector('.rows');
  if (!rows || document.getElementById('ur-engine')) return;
  const UR = window.EmberControllers.ur;
  const div = document.createElement('div');
  div.className = 'krow'; div.id = 'ur-engine';
  div.innerHTML = `<div class="t"><div class="nm">SDK engine mode</div><div class="ds" id="ur-engine-state">Checking the URnetwork engine…</div></div>
    <div class="val"><button class="chipbtn o" id="ur-best">Best Available</button>
    <button class="chipbtn" id="ur-disconnect">Disconnect</button></div>`;
  const countryWrap = document.createElement('div');
  countryWrap.className = 'krow'; countryWrap.id = 'ur-countries-row';
  countryWrap.innerHTML = `<div class="t"><div class="nm">Country</div><div class="ds">Pick an exit country, or use Best Available.</div></div>
    <div class="val"><span class="pchips" id="ur-countries"></span></div>`;
  rows.appendChild(div); rows.appendChild(countryWrap);
  const stateEl = div.querySelector('#ur-engine-state');
  const bestBtn = div.querySelector('#ur-best');
  const discBtn = div.querySelector('#ur-disconnect');
  const chipsEl = countryWrap.querySelector('#ur-countries');
  const firstAccountKey = async () => {
    const acct = (store.urnetworkAccounts || [])[0];
    if (!acct) return null;
    return window.ember.secrets.get('urnetwork:' + acct.id).catch(() => null);
  };
  // FIX-ADV B1: ur.connect is asynchronous — the
  // word painted here comes ONLY from ur.status's state machine
  // (idle/connecting/connected/failed + lastError), refreshed by
  // the poll below. Connected is painted only when status's own
  // connected field says so, never from a connect call returning.
  let lastUrErrorShown = '';
  const paint = st => {
    if (st && st.state) urLastState = String(st.state); // BUILD 2049 (D-9c): the off-page poll continuation keys on this
    if (!st) { stateEl.textContent = 'URnetwork engine state unavailable.'; return; }
    if (!st.available) {
      // BUILD 2050 (scan F-01): the host's reason IS the sentence —
      // paint it verbatim, with no renderer prefix or suffix of our
      // own (the reason already ends with the managed-profiles path).
      stateEl.textContent = st.reason || 'The URnetwork SDK engine is unavailable in this build.';
      disableWithReason(bestBtn, st.reason || 'SDK engine unavailable.');
      disableWithReason(discBtn, st.reason || 'SDK engine unavailable.');
      return;
    }
    if (st.state === 'failed') {
      stateEl.textContent = 'Connect failed' + (st.lastError ? ': ' + st.lastError : '.');
      if (st.lastError && st.lastError !== lastUrErrorShown) {
        lastUrErrorShown = st.lastError;
        showSvcError(new Error(st.lastError));
      }
      return;
    }
    if (st.state === 'connecting') {
      stateEl.textContent = 'Connecting — the SDK is searching for a provider…';
      return;
    }
    stateEl.textContent = st.connected
      ? 'Connected' + (st.country ? ' — exit ' + st.country : '') +
        // FIX-ADV H2 / BUILD 2050 (B-UR, migration maps §2.9a):
        // tunneled means the vendor CLI's SOCKS front answers
        // AND a through-SOCKS fetch has passed for this session —
        // the host only reports connected once that proof passed,
        // so a connected-but-untunneled paint should not occur;
        // if it ever does, the sentence stays honest about it.
        (st.tunneled ? ' · traffic proven through the engine' : ' · SDK session up, but traffic through the engine is not proven, so system traffic is not captured')
      : 'Not connected — Best Available picks the exit, or pin a country.';
  };
  let st = null;
  try { st = await UR.status(); } catch (e) { stateEl.textContent = 'URnetwork engine check failed: ' + (e.message || e); }
  paint(st);
  if (st && st.available) {
    const key = await firstAccountKey();
    if (!key) {
      disableWithReason(bestBtn, 'Add a URnetwork account below first — its vault key is what the engine connects with.');
    } else {
      bestBtn.onclick = async () => {
        try {
          // Async connect (FIX-ADV B1): the call returns the
          // 'connecting' word at once; the poll below follows
          // ur.status to Connected or Failed from there.
          paint(await UR.connect(key, ''));
          showSvcNote('URnetwork engine: Best Available connect started — the state above follows ur.status.');
        } catch (e) { showSvcError(e); }
      };
      // Country list (from the account session) as chips.
      try {
        const list = await UR.countries(key);
        if (Array.isArray(list) && list.length) {
          // The Session card's Countries stat paints from this
          // real SDK list — never a baked number (Round-1 F5).
          const sess = cardByHead(document, /session/i);
          if (sess) sess.querySelectorAll('.stat').forEach(stEl => {
            const l = stEl.querySelector('.l'); const n = stEl.querySelector('.n');
            if (l && n && /countries/i.test(l.textContent)) n.textContent = String(list.length);
          });
          chipsEl.innerHTML = list.slice(0, 24).map(cn => '<span class="pchip">' + esc(cn.name || cn.id) + '</span>').join('');
          wireChipGroup(chipsEl, async name => {
            const cn = list.find(x => (x.name || x.id) === name);
            if (!cn) return;
            try {
              paint(await UR.connect(key, cn.id || cn.name));
              showSvcNote('URnetwork engine: connecting to ' + (cn.name || cn.id) + ' — watch the state above.');
            } catch (e) { showSvcError(e); }
          });
        } else chipsEl.innerHTML = '<span class="ds">No country list from the SDK.</span>';
      } catch (e) { chipsEl.innerHTML = '<span class="ds">Country list unavailable: ' + esc(e.message || e) + '</span>'; }
    }
    discBtn.onclick = async () => {
      try { paint(await UR.disconnect()); } catch (e) { showSvcError(e); }
      render();
    };
    // Bounded polling: refreshed state comes from ur.status
    // only. BUILD 2049 (D-9c): the interval survives leaving
    // the page while connecting/connected (render's
    // stopUrPolling spares it) and stops once settled.
    stopUrPolling(true);
    urPollTimer = telemetryEvery(async () => {
      if (currentScreen !== 'urnetwork' && urLastState !== 'connecting' && urLastState !== 'connected') {
        stopUrPolling(true); return;
      }
      try { const st = await UR.status(); if (st && st.state) urLastState = String(st.state); if (currentScreen === 'urnetwork') paint(st); } catch { /* keep last painted state */ }
    }, 4000);
  }
}

/* ---------- URnetwork account form (unchanged behaviour) ---------- */
function wireUrForm() {
  const rows = document.querySelector('.rows');
  if (!rows || document.getElementById('ur-form')) return;
  // BUILD 2048K: the stored-account list (each row carries its
  // Remove control) mounts above the Add form.
  const list = document.createElement('div');
  list.id = 'ur-accounts';
  rows.appendChild(list);
  renderUrAccounts();
  const div = document.createElement('div');
  div.className = 'krow'; div.id = 'ur-form';
  div.innerHTML = `<div class="t"><div class="nm">Add account</div><div class="ds">API key is stored encrypted (safeStorage) — never in the state file.</div></div>
    <div class="val"><input id="ur-label" placeholder="Label"><input id="ur-key" type="password" placeholder="API key">
    <button class="chipbtn o" id="ur-add">Add</button></div>`;
  rows.appendChild(div);
  document.getElementById('ur-add').onclick = async () => {
    const label = document.getElementById('ur-label').value.trim();
    const key = document.getElementById('ur-key').value.trim();
    if (!label || !key) return;
    const id = 'ur-' + Date.now();
    await window.ember.secrets.set('urnetwork:' + id, key);
    store.urnetworkAccounts = [...(store.urnetworkAccounts || []), { id, label }];
    await window.ember.store.set('urnetworkAccounts', store.urnetworkAccounts);
    document.getElementById('ur-key').value = '';
    renderUrAccounts();
  };
}

/* ---------- URnetwork account removal (BUILD 2048K) ----------
 * The Add flow above had NO inverse: the secret bridge exposed
 * only get/set/has, so a removed account's `urn_` key would have
 * survived in the vault forever. Removal is now complete, in
 * this order: emberConfirm (the destructive-action shape every
 * other delete in this file uses) -> the live-session guard ->
 * the store record is dropped AND persisted -> the vault key is
 * deleted outright via secrets.delete('urnetwork:<id>').
 * Selection: there is no account picker in this build — the SDK
 * engine connects with the FIRST stored account (paintUrPage /
 * firstAccountKey in wireUrEngineSection), so the first account
 * IS the active one. Removing it falls back honestly to the
 * first remaining account (or none); removing any other account
 * never changes the active one.
 * Live-session guard shape — REFUSE, never disconnect-first:
 * silently tearing down a live tunnel the owner may be relying
 * on (other apps ride it) would be a worse surprise than the
 * removal itself, and this file's honest shape for "cannot do
 * that right now" is a surfaced reason (showSvcError /
 * disableWithReason), not a hidden side effect. Only the ACTIVE
 * account is guarded: a live session connected with ITS key —
 * any other account's key is not in use and removes freely. */
function renderUrAccounts() {
  const list = document.getElementById('ur-accounts');
  if (!list) return;
  list.innerHTML = '';
  (store.urnetworkAccounts || []).forEach((acct, idx) => {
    const row = document.createElement('div');
    row.className = 'krow'; row.id = 'ur-account-' + acct.id;
    row.innerHTML = '<div class="t"><div class="nm">' + esc(acct.label || 'URnetwork account') + '</div>' +
      '<div class="ds">' + (idx === 0
        ? 'Active account — the SDK engine connects with this account. Key lives in the vault.'
        : 'Stored account — key lives in the vault.') + '</div></div>';
    const val = document.createElement('div');
    val.className = 'val';
    const btn = document.createElement('button');
    btn.className = 'chipbtn'; btn.id = 'ur-remove-' + acct.id; btn.textContent = 'Remove';
    btn.onclick = () => { removeUrAccount(acct.id).catch(e => showSvcError(e)); };
    val.appendChild(btn);
    row.appendChild(val);
    list.appendChild(row);
  });
}
async function urSessionLive() {
  try {
    const UR = window.EmberControllers && window.EmberControllers.ur;
    if (UR && typeof UR.status === 'function') {
      const st = await UR.status();
      if (st && (st.connected || isConnectedWord(st.state))) return true;
    }
  } catch { /* the engine word below is the other live proof */ }
  return isConnectedWord(engineState.get('urnetwork'));
}
async function removeUrAccount(id) {
  const accounts = store.urnetworkAccounts || [];
  const acct = accounts.find(a => a.id === id);
  if (!acct) return false;
  const label = acct.label || 'URnetwork account';
  if (!(await emberConfirm('Remove URnetwork account "' + label + '"? Its API key will be deleted from the vault.'))) return false;
  const isActive = accounts[0] && accounts[0].id === id;
  if (isActive && await urSessionLive()) {
    showSvcError(new Error('URnetwork account "' + label + '" is the active account and a URnetwork session is live on it — disconnect URnetwork first, then remove the account.'));
    return false;
  }
  store.urnetworkAccounts = accounts.filter(a => a.id !== id);
  await window.ember.store.set('urnetworkAccounts', store.urnetworkAccounts);
  if (window.ember.secrets && typeof window.ember.secrets.delete === 'function') {
    await window.ember.secrets.delete('urnetwork:' + id);
  } else if (window.ember.secrets) {
    // Pre-2048K bridge (no secret:delete): clearing via set('')
    // is main's other deletion path — the key still ends up gone.
    await window.ember.secrets.set('urnetwork:' + id, '');
  }
  renderUrAccounts();
  const next = store.urnetworkAccounts[0];
  showSvcNote('URnetwork account "' + label + '" removed — its vault key was deleted.' +
    (isActive ? (next
      ? ' The SDK engine will now connect with "' + (next.label || 'URnetwork account') + '".'
      : ' No URnetwork accounts remain.') : ''));
  return true;
}

function wireControls() {
  // The engine section must be rebuilt BEFORE wireToggles so its
  // toggles get their per-engine bindings.
  if (currentScreen === 'settings') buildEngineSection();
  // Round-1 F5: paint every dynamic slot from real state BEFORE
  // the wiring passes below bind the (possibly repainted) DOM.
  paintEnginePage();
  wireToggles();
  /* BUILD 2051 scalefix (owner order 2026-12-01): the route
   * bar's compact connect button is THE connect control —
   * the only one on every page (the engine-page ring/pill
   * and its binding are removed; DEV-BR-2 is owner-rejected).
   * It binds the same toggleConnect path, resolving the
   * engine exactly as the bar paints it (the screen's
   * engine, else the selected engine on tab pages). */
  const routeBtn = document.getElementById('route-connect');
  if (routeBtn) {
    routeBtn.style.cursor = 'pointer';
    routeBtn.onclick = () => toggleConnect(engineOf(currentScreen) || store.selectedEngine || 'mozilla');
  }
  document.querySelectorAll('[data-action="update"]').forEach(b => b.onclick = checkUpdate);
  wireChipbtns();
  wireKrows();
  // BUILD 2047 (item 4): the engine section's .val rows bind
  // HERE, after wireToggles bound its .tgl knobs — and
  // wireSettingsPage must NOT re-run wireEngineSection (it used
  // to: buildEngineSection rebuilt the section's innerHTML
  // AFTER wireToggles, discarding every toggle binding and
  // leaving the section's toggles live-looking but inert).
  if (currentScreen === 'settings') wireEngineSection();
  if (currentScreen === 'settings') wireSettingsPage();
  if (currentScreen === 'servers') wireServersPage();
  if (currentScreen === 'urnetwork') { wireUrEngineSection().catch(() => {}); wireUrForm(); }
  if (currentScreen === 'logs') wireLogsPage();
}

/* ---------- traffic accounting session (UI-S-B2 task 2) ----------
 * controllers.js polls the connected core's /debug/vars and hands
 * DELTAS to EmberControllers.onTraffic. Here they accumulate into
 * the connected profile's upBytes/downBytes (persisted throttled:
 * at most every 10 s, plus a flush on disconnect) and into the
 * session total the data budget (settings.sessionBudgetMb) is
 * checked against. */
let trafficSession = null; // {engine, profileId, bytes, lastPersist}
let v2rayHopActive = false;
async function onTrafficDelta(d) {
  if (!trafficSession || !d) return;
  const p = (store.profiles || []).find(x => x.id === trafficSession.profileId);
  if (!p) return;
  p.upBytes = (p.upBytes || 0) + (d.up || 0);
  p.downBytes = (p.downBytes || 0) + (d.down || 0);
  trafficSession.bytes += (d.up || 0) + (d.down || 0);
  trafficSession.down = (trafficSession.down || 0) + (d.down || 0);
  const now = Date.now();
  if (now - trafficSession.lastPersist >= 10000) {
    trafficSession.lastPersist = now;
    await persistProfiles().catch(() => {});
    if (currentScreen === 'servers') renderServersPage();
  }
  const budgetMb = Number(settingGet('sessionBudgetMb') || 0);
  if (budgetMb > 0 && trafficSession.bytes > budgetMb * 1024 * 1024) {
    const eng = trafficSession.engine;
    showSvcNote('Session data budget passed (' + budgetMb + ' MB) — disconnecting.');
    await toggleConnect(eng).catch(() => {});
  }
}
if (window.EmberControllers) window.EmberControllers.onTraffic = d => { onTrafficDelta(d).catch(() => {}); };
async function endTrafficSession() {
  if (!trafficSession) return;
  trafficSession = null;
  await persistProfiles().catch(() => {});
}

/* ---------- connected-but-blocked watcher (FIX-ROUND2 item 2) ----------
 * The owner's standing exception (Android 2151): this alert ships
 * DEFAULT ON (settings.connectedButBlocked). While the v2ray
 * engine — or urnetwork, whose managed profiles ride the same
 * Xray core — reports Connected, evaluate every 15 s using ONLY
 * signals that already exist:
 *   (a) session downlink: the controllers' traffic poller hands
 *       deltas to onTrafficDelta above, which accumulates them
 *       into trafficSession.down (a boot-adopted session has no
 *       trafficSession, so it falls back to the connected
 *       profile's persisted downBytes growth);
 *   (b) window.ember.dnsProbe through the live SOCKS
 *       (127.0.0.1:<socksPort>) to the current remote DNS server
 *       — the same bridge and server pick as the Servers
 *       inspector's DNS ping.
 * Verdict 'blocked' only when ALL hold: toggle on, connected for
 * >= 60 s, downlink growth over the last 60 s is ~0 (<= the
 * epsilon below), and the DNS probe fails. The alert is the
 * sticky service bar; it clears when traffic resumes (or the
 * probe recovers) and on disconnect, and the user can dismiss
 * it — a dismissal holds until the verdict clears and re-fires.
 * The watcher exists ONLY while Connected: its interval is
 * created on the engineState transition into Connected and
 * cleared on the way out — no polling outside a connected
 * session. */
const BLOCKED_ALERT_TEXT = 'Connected but blocked — the tunnel is up but no traffic is passing.';
const BLOCKED_MIN_CONNECTED_MS = 60000;
const BLOCKED_WINDOW_MS = 60000;
const BLOCKED_TICK_MS = 15000;
const BLOCKED_DOWNLINK_EPSILON = 1024; // "~0 bytes" of downlink growth over the window
let blockedAlertOn = false;

/* Pure verdict (stub-tested): inputs -> alert bool. */
function blockedVerdict(v) {
  return !!(v && v.toggleOn
    && v.connectedMs >= BLOCKED_MIN_CONNECTED_MS
    && v.downlinkGrowth <= BLOCKED_DOWNLINK_EPSILON
    && !v.probeOk);
}

/* Pure alert gate (stub-tested, FIX-ADV M3): a raw verdict is
 * not always an alert. With a LIVE trafficSession the downlink
 * evidence is real, so one failed probe suffices; with the
 * persisted-counter fallback (a boot-adopted session, whose
 * downBytes can only grow via a trafficSession it does not
 * have) the evidence is weak, so TWO consecutive failed probes
 * (two watcher cycles) are required before alerting. */
function blockedAlertDue(v) {
  if (!v || !v.verdict) return false;
  if (v.liveSession) return true;
  return (v.consecutiveFails || 0) >= 2;
}

function showBlockedAlert() {
  blockedAlertOn = true;
  const bar = document.getElementById('svcbar');
  const word = document.getElementById('svcword');
  if (word) word.textContent = BLOCKED_ALERT_TEXT;
  if (bar) bar.classList.add('show');
}
function clearBlockedAlert() {
  if (!blockedAlertOn) return;
  blockedAlertOn = false;
  refreshServiceBar();
}

const blockedWatcher = {
  timer: null, engine: null, since: 0, samples: [], dismissed: false, failedProbes: 0,
  downlink(engine) {
    if (trafficSession && trafficSession.engine === engine) return trafficSession.down || 0;
    const p = selectedProfileFor(engine);
    return p ? (p.downBytes || 0) : 0;
  },
  sync() {
    const eng = ['v2ray', 'urnetwork'].find(e => isConnectedWord(engineState.get(e))) || null;
    if (eng && this.timer && this.engine !== eng) this.stop();
    if (eng && !this.timer) {
      this.engine = eng;
      this.since = Date.now();
      this.samples = [{ t: this.since, down: this.downlink(eng) }];
      this.dismissed = false;
      this.failedProbes = 0;
      this.timer = setInterval(() => { this.tick().catch(() => {}); }, BLOCKED_TICK_MS);
    } else if (!eng && this.timer) this.stop();
  },
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null; this.engine = null; this.samples = []; this.failedProbes = 0;
    clearBlockedAlert();
  },
  dismiss() { this.dismissed = true; },
  async tick() {
    const eng = this.engine;
    if (!eng || !isConnectedWord(engineState.get(eng))) { this.sync(); return; }
    const now = Date.now();
    const down = this.downlink(eng);
    this.samples.push({ t: now, down });
    while (this.samples.length > 2 && this.samples[1].t <= now - BLOCKED_WINDOW_MS) this.samples.shift();
    const base = [...this.samples].reverse().find(s => s.t <= now - BLOCKED_WINDOW_MS) || this.samples[0];
    const growth = down - base.down;
    const connectedMs = now - this.since;
    const toggleOn = settingGet('connectedButBlocked') !== false;
    // Cheap gates first: the DNS probe runs only when every other
    // condition already points at 'blocked' (the probe itself
    // would otherwise add tunnel traffic to the growth signal).
    // If the bridge is unavailable the probe counts as OK — no
    // alert without a proven-failed probe.
    // FIX-ADV M3(a): the probe target is a PLAIN (non-DoH) DNS
    // server from the resolved chain. When the chain contains
    // none (a DoH-only setup), a raw-TCP probe has no valid
    // target — the probe is INAPPLICABLE and counts as OK, never
    // as a failure (the old hard-coded 8.8.8.8 fallback could
    // false-alarm a healthy DoH tunnel).
    let probeOk = true;
    if (toggleOn && connectedMs >= BLOCKED_MIN_CONNECTED_MS && growth <= BLOCKED_DOWNLINK_EPSILON
        && window.ember && typeof window.ember.dnsProbe === 'function') {
      const chain = EP.resolveDnsServers({
        dnsPreset: settingGet('dnsPreset'), dnsTransport: settingGet('dnsTransport'),
        remoteDns: settingGet('remoteDns'), localDns: settingGet('localDns'),
      });
      const dnsServer = chain.find(s => /^\d{1,3}(\.\d{1,3}){3}$/.test(s));
      if (dnsServer) {
        const c = CTRLS[eng];
        const r = await window.ember.dnsProbe({ socksHost: '127.0.0.1',
          socksPort: (c && c.cfg && c.cfg.socksPort) || settingGet('socksPort'),
          dnsServer }).catch(() => ({ ok: false }));
        probeOk = !!(r && r.ok);
      }
    }
    const verdict = blockedVerdict({ toggleOn, connectedMs, downlinkGrowth: growth, probeOk });
    // FIX-ADV M3(b): downlink evidence from the persisted-counter
    // fallback (no live trafficSession — a boot-adopted session)
    // needs TWO consecutive failed probes before the alert; a
    // live trafficSession's evidence alerts on the first.
    const liveSession = !!(trafficSession && trafficSession.engine === eng);
    this.failedProbes = verdict ? (this.failedProbes || 0) + 1 : 0;
    const due = blockedAlertDue({ verdict, liveSession, consecutiveFails: this.failedProbes });
    if (due) {
      if (!this.dismissed) showBlockedAlert();
    } else if (!verdict) {
      this.dismissed = false; // a cleared verdict re-arms the alert
      clearBlockedAlert();
    }
  },
};

/* ---------- emergency-connect walk (UI-S-B2 task 7, Android 2095) ----------
 * After a connect failure's sticky error, offer the alternatives
 * panel: every button performs a REAL action, dismiss is always
 * available. No dead buttons. */
/* BUILD 2053 (A2): THE transport stripper — the one shared
 * helper every user surface uses. IPC wrappers ("Error
 * invoking remote method 'svc:call': Error: …"), 'svc:call'
 * strings and internal verb plumbing are peeled off ANY
 * error text before it is shown; the RAW text still goes to
 * service.log (the toggleConnect FAILED line logs e.message
 * untouched — logs keep raw, user surfaces never). The
 * owner's 2052 session showed the unpeeled shape verbatim in
 * the UI: "Error invoking remote method 'svc:call': Error:
 * aether-register is already running". */
function stripTransportText(raw) {
  let text = String(raw == null ? '' : raw).trim();
  // Unwrap the IPC wrapper wherever it sits (Electron's own
  // shape leads with it; a re-thrown host error can carry it
  // mid-string).
  text = text.replace(/Error invoking remote method '[^']*':\s*(?:Error:\s*)?/gi, '');
  // Peel a leading "Error:" the wrapper or the Error object
  // itself contributed, repeatedly — wrappers nest when a
  // host error is re-thrown across the bridge.
  let prev = null;
  while (prev !== text) {
    prev = text;
    text = text
      .replace(/^Error invoking remote method '[^']*':\s*/i, '')
      .replace(/^Error:\s*/i, '')
      .trim();
  }
  // Any 'svc:call' plumbing that survived mid-string.
  text = text.replace(/\bsvc:call\b\s*:?\s*/g, '').trim();
  return text;
}
/* BUILD 2049 (Item 4, D-10): transport plumbing never reaches
 * the user — strings carrying IPC wrapping or internal verb
 * names are replaced by the engine's own plain sentence; the
 * raw text still goes to service.log via shellLog.
 * BUILD 2053 (A2): the non-transport fallthrough now also
 * passes through stripTransportText, so a message that
 * merely CONTAINS plumbing (without matching the timeout
 * shape above) is still shown peeled. */
function userFacingFailureText(engine, err, realState) {
  const raw = String((err && err.message) || err || '');
  if (/svc:call|invoking remote method|service call timed out/i.test(raw)) {
    return (ENGINE_LABEL[engine] || 'Engine') + ' did not answer in time' +
      (realState && realState.detail ? ' — ' + realState.detail : '') + '.';
  }
  return stripTransportText(raw);
}
function showEmergencyAlternatives(engine, err) {
  // BUILD 2044 (F4): never stack a second alternatives dialog —
  // one failure, one dialog.
  // FIX ROUND 1 (H3): the alternatives dialog carries its OWN
  // marker (#ember-alt-dialog). The old guard matched ANY
  // .ember-dialog-wrap — a class shared by emberDialog
  // (confirm/prompt) and the app-lock gate — so a connect failure
  // landing while an unrelated dialog was open got ZERO notices:
  // the sticky bar is suppressed when the walk is routed to
  // (F4), and the walk declined silently. Invariant now: exactly
  // one notice in every path — this dialog XOR the sticky bar,
  // never zero, never two. An alternatives dialog already open
  // IS this failure class's notice, so a repeat failure adds
  // nothing; an UNRELATED dialog blocking the walk falls back
  // to the sticky bar.
  if (document.querySelector('#ember-alt-dialog')) return;
  if (document.querySelector('.ember-dialog-wrap')) {
    showSvcError(err instanceof Error ? err : new Error(String((err && err.message) || err || 'Connect failed.')));
    return;
  }
  const wrap = document.createElement('div');
  wrap.className = 'ember-dialog-wrap';
  wrap.id = 'ember-alt-dialog';
  const panel = document.createElement('div');
  panel.className = 'ember-dialog';
  const msg = document.createElement('div');
  msg.className = 'ember-dialog-msg';
  msg.textContent = (ENGINE_LABEL[engine] || 'Engine') + ' did not connect' +
    (err ? ': ' + (err.message || String(err)) : '') + ' Try one of these instead:';
  panel.appendChild(msg);
  const close = () => wrap.remove();
  const addBtn = (label, fn) => {
    const b = document.createElement('button');
    b.className = 'ember-dialog-btn'; b.textContent = label;
    b.onclick = async () => { close(); try { await fn(); } catch (e) { showSvcError(e); } };
    panel.appendChild(b);
  };
  addBtn('Try next best config', async () => {
    const want = engine === 'urnetwork' ? 'v2ray' : engine;
    let candidates = (store.profiles || []).filter(p => p.engine === want && !p.quarantined && p.id !== store.selectedProfileId);
    if (!candidates.length) candidates = (store.profiles || []).filter(p => p.engine === want && !p.quarantined);
    if (!candidates.length) { showSvcNote('No other non-quarantined config to try.'); return; }
    if (candidates.every(p => p.lastPingMs == null)) await pingAllProfiles();
    candidates.sort((a, b) => (a.lastPingMs == null ? 1e9 : a.lastPingMs) - (b.lastPingMs == null ? 1e9 : b.lastPingMs));
    const best = candidates.find(p => !p.quarantined);
    if (!best) { showSvcNote('Every candidate is quarantined — restore one on the Servers page.'); return; }
    store.selectedProfileId = best.id;
    await window.ember.store.set('selectedProfileId', best.id);
    showSvcNote('Trying next best config: ' + best.name);
    await toggleConnect(engine);
  });
  addBtn('Switch capture mode and retry', async () => {
    const tun = settingGet('tunMode') !== false;
    await persistSetting('tunMode', !tun);
    // BUILD 2048 (scan F-15e): no system-proxy write — the key was
    // write-only (nothing ever set the Windows system proxy from
    // it). Switching to Proxy mode only drops the TUN bridge;
    // Ember's SOCKS remains for apps configured to use it.
    showSvcNote('Capture mode switched to ' + (!tun ? 'TUN' : 'Proxy') + ' — retrying.');
    await toggleConnect(engine);
  });
  if (engine === 'v2ray' || engine === 'urnetwork') {
    addBtn('Enable ByeDPI hop and retry', async () => {
      await persistSetting('byedpiHop', true);
      showSvcNote('ByeDPI hop on — retrying through ciadpi.');
      await toggleConnect(engine);
    });
  }
  addBtn('Open logs', () => { location.hash = '#/logs'; });
  addBtn('Save problem report', () => saveProblemReport());
  const dismiss = document.createElement('button');
  dismiss.className = 'ember-dialog-btn ok'; dismiss.textContent = 'Dismiss';
  dismiss.onclick = close;
  panel.appendChild(dismiss);
  wrap.appendChild(panel);
  wrap.addEventListener('mousedown', ev => { if (ev.target === wrap) close(); });
  document.body.appendChild(wrap);
}

/* BUILD 2047 (item 9): shell connect instrumentation — the
 * service accepts a `shell.log` verb that writes the line into
 * service.log. Fire-and-forget: a logging failure must never
 * disturb a connect. Purpose: the next PC log distinguishes
 * "never attempted" from "attempted and died in the shell"
 * (the 2046 log's WARP/OpenVPN silence was undiagnosable). */
/* BUILD 2050 (spec §2.4, D2): telemetry timers run through
 * mvEvery (renderer/mv-every.js — visibility-paused, with a
 * catch-up tick on return). The fallback keeps the plain
 * cadence when the helper was not loaded (stub harnesses load
 * this file standalone). Proof loops never use this. */
function telemetryEvery(fn, ms) {
  if (typeof window !== 'undefined' && typeof window.mvEvery === 'function') return window.mvEvery(fn, ms);
  const id = setInterval(fn, ms);
  return { stop() { clearInterval(id); } };
}

function shellLog(line) {
  try {
    const p = window.ember && window.ember.call && window.ember.call('shell.log', { line: String(line) });
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch { /* instrumentation only */ }
}

/* ---------- connect orchestration ---------- */
/* BUILD 2049 (Item 4, D-2): a timeout is NOT a verdict — after
 * any connect/disconnect rejection, the engine's REAL state is
 * re-read through the controllers' readRealState (the same
 * proof-grade surfaces reconcile() uses at boot) and THAT is
 * painted: Connected only on the engine's own proof-grade
 * reading; Failed only on a confirmed dead/failed reading (or
 * an unreachable re-read, and then the reason says the state
 * could not be confirmed — never the raw call error dressed as
 * a connect verdict). Returns the reading (or null). */
async function resolveFromRealState(engine, phase) {
  const read = window.EmberControllers.readRealState;
  if (typeof read !== 'function') return null;
  let rs = null;
  try { rs = await read(engine, { sessionEngine: engine }); } catch { rs = null; }
  if (!rs) {
    engineState.set(engine, 'Failed');
    return { word: 'Failed', running: false, detail: 'state could not be confirmed', unconfirmed: true };
  }
  const c = CTRLS[engine];
  if (engine === 'lantern') {
    // The Lantern controller's running accessor already tracks
    // the daemon word the re-read just refreshed.
  } else if (engine === 'warp') {
    CTRLS.warp.wg.running = !!rs.running;
  } else if (c) {
    c.running = !!rs.running;
  }
  engineState.set(engine, rs.word);
  if ((engine === 'emberwarp' || engine === 'masque') && CTRLS.emberwarp) {
    for (const f of CTRLS.emberwarp.faceEngines) engineState.set(f, rs.word);
  }
  shellLog('shell resolveFromRealState engine=' + engine + ' phase=' + (phase || '') +
    ' word=' + rs.word + (rs.detail ? ' detail=' + rs.detail : ''));
  return rs;
}
/* BUILD 2049 (Item 4, D-3): the deliberate cancel — a second
 * tap during Connecting. The engine's own stop path runs (its
 * generation bump invalidates the in-flight connect, which
 * settles as cancelled), the word resolves to Idle, and NO
 * dialog opens: a user cancel is not a failure. */
async function cancelInFlightConnect(engine, c) {
  shellLog('shell toggleConnect engine=' + engine + ' second tap during Connecting = deliberate cancel');
  try {
    if (engine === 'lantern') await c.disconnect();
    else if (engine === 'warp') await c.disconnect();
    else if (typeof c.stop === 'function') await c.stop();
  } catch (e) {
    // The cancel's teardown was refused — resolve from the
    // engine's real state instead of painting the refusal.
    await resolveFromRealState(engine, 'cancel');
    refreshRailStates(); refreshConnectBar();
    return;
  }
  if (engine === 'v2ray' || engine === 'urnetwork') {
    if (v2rayHopActive) { v2rayHopActive = false; await BYEDPI.stopForHop().catch(() => {}); }
    await endTrafficSession().catch(() => {});
  }
  engineState.set(engine, 'Idle');
  showSvcNote((ENGINE_LABEL[engine] || 'Engine') + ' connect cancelled.');
  refreshRailStates(); refreshConnectBar();
}
/* BUILD 2052 (W4): stop every OTHER connected engine before a
 * Psiphon connect — the old host's exclusivity rule. Best-effort
 * per engine (a refusal is logged, never fatal), and every stop
 * is written to service.log so the sequencing is provable from
 * the log alone. The two Aether faces are one engine — starting
 * one never "stops" the other. */
async function stopOtherConnectedEngines(selfEngine) {
  for (const name of Object.keys(CTRLS)) {
    if (name === selfEngine) continue;
    if ((selfEngine === 'emberwarp' || selfEngine === 'masque') && (name === 'emberwarp' || name === 'masque')) continue;
    const other = CTRLS[name];
    if (!other || !other.running) continue;
    try {
      shellLog('shell exclusivity: stopping ' + name + ' before ' + selfEngine + ' connect');
      if (name === 'lantern' || name === 'warp') await other.disconnect();
      else if (name === 'v2ray') await other.stop('singbox');
      else if (typeof other.stop === 'function') await other.stop();
      else if (typeof other.disconnect === 'function') await other.disconnect();
    } catch (e) {
      shellLog('shell exclusivity: stop of ' + name + ' refused: ' + (e && e.message ? e.message : String(e)));
    }
  }
}

async function toggleConnect(engine) {
  if (!engine || !CTRLS[engine]) return;
  const c = CTRLS[engine];
  // BUILD 2047 (item 9): entry instrumentation — engine, the
  // state word at entry, and whether a profile is selected.
  const entryProfile = selectedProfileFor(engine) || selectedProfile();
  shellLog('shell toggleConnect engine=' + engine + ' state=' + engineState.get(engine) +
    ' running=' + !!c.running + ' profile=' + (entryProfile ? entryProfile.name : 'none'));
  // BUILD 2049 (Item 4, D-3): a second tap during Connecting
  // is a DELIBERATE CANCEL — it routes to the engine's stop
  // path and resolves to Idle (no dialog). This supersedes the
  // 2047 H3 refusal note for the Connecting family; a tap
  // during Stopping remains the only refused tap. (The 2046
  // anti-shape is locked the other way: a SETTLED Connected
  // engine's second tap is its normal disconnect, below —
  // cancel applies only while Connecting.)
  const entryWord = String(engineState.get(engine) || '').trim().toLowerCase();
  if (entryWord === 'stopping') {
    showSvcNote(engineLabel(engine) + ' is already stopping — wait for it to finish.');
    shellLog('shell toggleConnect engine=' + engine + ' ignored: already stopping');
    return;
  }
  if (isInFlightWord(engineState.get(engine)) && !isConnectedWord(engineState.get(engine))) {
    await cancelInFlightConnect(engine, c);
    return;
  }
  // Capture mode (FIX-ROUND4): the canonical setting, read fresh at
  // every connect — Proxy mode is tunMode === false. Passed into
  // every ProcEngine-family start below (controllers resolve the
  // same value from window.__emberSettings when no opts arrive).
  // The emergency walk's retries and auto-connect call this same
  // function, so they inherit the live setting — including a mode
  // the walk itself just switched.
  const proxyMode = settingGet('tunMode') === false;
  // BUILD 2047 (item 2): paint the in-flight word SYNCHRONOUSLY
  // at tap time, before the first awaited service call — the
  // controllers refine it (Starting / Registering / …) as the
  // connect proceeds, and the catch below resolves it to Failed.
  // Without this, a connect whose first step is a slow await
  // (OpenVPN config materialisation, sing-box config write)
  // showed a dead, idle-looking ring until it finished.
  // BUILD 2048 (scan F-8): capture wasConnected BEFORE the
  // pre-paint below overwrites the word. LanternEngine has no
  // `running` property, so a Connected Lantern was repainted
  // 'Stopping' first and the lantern branch's === 'Connected'
  // test could NEVER be true — tapping DISCONNECT re-connected.
  // The branch now tests this captured value.
  const wasConnected = isConnectedWord(engineState.get(engine));
  const togglePhase = wasConnected ? 'disconnect' : 'connect';
  engineState.set(engine, (c.running || isConnectedWord(engineState.get(engine))) ? 'Stopping' : 'Connecting');
  try {
    if (engine === 'lantern') {
      if (wasConnected) await c.disconnect(); else await c.connect(store.lantern && store.lantern.selectedServer);
    } else if (engine === 'warp') {
      await c.toggle();
    } else if (engine === 'v2ray' || engine === 'urnetwork') {
      const sb = CTRLS.singbox; // sing-box second core (hy2/tuic/naive/snell/anytls profiles)
      if (c.running || (sb && sb.running)) {
        if (sb && sb.running) await sb.stop(); else await c.stop();
        if (v2rayHopActive) { v2rayHopActive = false; await BYEDPI.stopForHop().catch(() => {}); }
        await endTrafficSession();
        // BUILD 2055 (WS3): user intent — a deliberate disconnect
        // of the last covered session releases the kill switch
        // (the helper filters: urnetwork is not covered and never
        // disarms; a still-Connected Mozilla session holds it).
        await killSwitchUserDisconnected(engine);
      }
      else {
        // The selected profile may be a sing-box profile even though
        // selectedProfileFor(engine) only matches engine 'v2ray'.
        const sel = selectedProfile();
        const p = (sel && (sel.engine === 'v2ray' || sel.engine === 'singbox')) ? sel : selectedProfileFor(engine);
        if (!p) throw new Error('No ' + ENGINE_LABEL[engine] + ' config selected — import one on the Servers page first.');
        if (p.quarantined) throw new Error('Profile "' + p.name + '" is quarantined by the ping sweep — restore it on the Servers page first.');
        if (p.engine === 'singbox') {
          // sing-box path: Xray cannot speak these protocols. The
          // config is built by profiles.js buildSingboxConfig and
          // delivered as a FILE via main (sing-box has no stdin
          // mode). No ByeDPI hop (the sing-box builder emits no
          // chaining) and no traffic counters (the poller reads the
          // Xray metrics endpoint, which sing-box does not serve —
          // the session honestly shows none).
          const sbCfg = EP.buildSingboxConfig(p, {
            remoteDns: settingGet('remoteDns'),
            dnsPreset: settingGet('dnsPreset'),
            dnsTransport: settingGet('dnsTransport'),
            localDns: settingGet('localDns'),
            listenAddress: settingGet('listenAddress'),
            lanSharing: settingGet('lanSharing'),
          });
          await sb.startWithConfig(JSON.stringify(sbCfg, null, 1), { proxyMode });
          trafficSession = { engine, profileId: p.id, bytes: 0, down: 0, lastPersist: Date.now() };
          refreshRailStates(); refreshConnectBar();
          return;
        }
        if (!['vless', 'vmess', 'trojan', 'ss', 'socks'].includes(p.protocol)) {
          throw new Error('Profile "' + p.name + '" (' + p.protocol + ') cannot run on the Xray engine.');
        }
        // LAN auth password comes from the vault, never the store.
        const lanPass = settingGet('lanSharing')
          ? await window.ember.secrets.get('lanAuthPass').catch(() => null) : null;
        // ByeDPI hop (task 8): start ciadpi for the hop BEFORE
        // building the config that chains through it; torn down
        // on disconnect and on any connect failure below.
        let hop = null;
        if (settingGet('byedpiHop') === true) {
          await BYEDPI.startForHop();
          v2rayHopActive = true;
          hop = { host: '127.0.0.1', port: BYEDPI.socksPort };
        }
        try {
          const cfg = EP.buildXrayConfig(p, {
            socksPort: (c.cfg && c.cfg.socksPort) || settingGet('socksPort'),
            remoteDns: settingGet('remoteDns'),
            domainStrategy: settingGet('domainStrategy'),
            routingPreset: settingGet('routingPreset'),
            sniffing: settingGet('sniffing'),
            fakeDns: settingGet('fakeDns'),
            dnsPreset: settingGet('dnsPreset'),
            dnsTransport: settingGet('dnsTransport'),
            localDns: settingGet('localDns'),
            listenAddress: settingGet('listenAddress'),
            lanSharing: settingGet('lanSharing'),
            lanAuth: lanPass ? { user: settingGet('lanAuthUser'), pass: lanPass } : null,
            trafficAccounting: settingGet('trafficAccounting'),
            hop,
          });
          await c.start([], JSON.stringify(cfg, null, 1), { proxyMode });
        } catch (e) {
          if (v2rayHopActive) { v2rayHopActive = false; await BYEDPI.stopForHop().catch(() => {}); }
          throw e;
        }
        trafficSession = { engine, profileId: p.id, bytes: 0, down: 0, lastPersist: Date.now() };
      }
    } else if (engine === 'wireguard') {
      if (c.running) await c.stop();
      else {
        const p = selectedProfileFor('wireguard');
        if (!p || !p.confText) throw new Error('No WireGuard config selected — import a .conf profile first.');
        if (p.quarantined) throw new Error('Profile "' + p.name + '" is quarantined by the ping sweep — restore it on the Servers page first.');
        // The selected profile's identity names the tunnel on the
        // service (audit W5) — never a shared constant.
        await c.start(p.confText, p.name || p.id);
      }
    } else if (engine === 'openvpn') {
      await c.toggle(selectedProfileFor('openvpn'));
      // BUILD 2055 (WS3): user intent — a deliberate OpenVPN
      // disconnect releases the kill switch when it was the last
      // covered session (OpenVPN is covered: the host resolves
      // its fixed adapter name).
      if (wasConnected) await killSwitchUserDisconnected(engine);
    } else if (engine === 'psiphon' && !wasConnected) {
      // BUILD 2052 (W4): engine exclusivity before a Psiphon
      // connect — the old host's rule ("One tunnel at a time:
      // the other engines go off first"). On the owner's
      // 2026-12-01 run xray/mozilla/psiphon were alive together
      // and Psiphon read OUR OWN TUN as its network
      // (networkType=VPN) while its dials died inside the other
      // engine's bridge window.
      await stopOtherConnectedEngines('psiphon');
      await c.toggle(undefined, undefined, { proxyMode });
    } else if (engine === 'mozilla' && !wasConnected) {
      /* BUILD 2049 (Item 1, D1): the connect-time bootstrap
       * handoff — prepareIfNeeded runs BEFORE the core is told
       * to connect; a failed verdict aborts the connect with
       * the verdict's plain sentence, a cancelled verdict
       * aborts quietly (mirrors ember_shell.dart _toggleMozilla). */
      const verdict = await CTRLS.mozilla.prepareIfNeeded();
      if (verdict && verdict.verdict === 'failed') {
        throw new Error(verdict.message || 'Bootstrap via the chosen donor failed.');
      }
      if (verdict && verdict.verdict === 'cancelled') {
        engineState.set(engine, 'Idle');
        refreshRailStates(); refreshConnectBar();
        return;
      }
      await c.toggle(undefined, undefined, { proxyMode });
    } else {
      // mozilla disconnect / psiphon / emberwarp / masque (ProcEngine family)
      const ksWasConnected = wasConnected;
      await c.toggle(undefined, undefined, { proxyMode });
      // BUILD 2055 (WS3): user intent — a deliberate disconnect
      // releases the kill switch when it was the last covered
      // session (the helper filters: psiphon / emberwarp /
      // masque are not covered and never disarm; a connect —
      // wasConnected false — never reaches the disarm).
      if (ksWasConnected) await killSwitchUserDisconnected(engine);
    }
  } catch (e) {
    // BUILD 2047 (item 9): the failure, with its message, goes to
    // service.log too — "attempted and died in the shell" must be
    // provable from the log alone.
    shellLog('shell toggleConnect FAILED engine=' + engine + ' error=' + (e && e.message ? e.message : String(e)));
    if (e && e.cancelled) {
      // BUILD 2049 (D-3/D-7): a superseded connect is a cancel,
      // not a failure — Idle, no dialog, no sticky error.
      engineState.set(engine, 'Idle');
      refreshRailStates(); refreshConnectBar();
      return;
    }
    /* BUILD 2049 (Item 4, D-2): a timeout is not a verdict —
     * resolve from the engine's REAL state before painting
     * anything. The dialog opens only on a confirmed
     * not-connected reading, its text is built from the
     * re-read state (D-10), and a failed DISCONNECT never
     * produces a "did not connect" dialog. This supersedes the
     * F-17 local-flag rule, whose Lantern case was always-false
     * (no running property) and whose ProcEngine case painted
     * from a memory of the call instead of a reading of the
     * state. */
    let rs = await resolveFromRealState(engine, togglePhase);
    /* BUILD 2049 WS-C (review M-4): a re-read of 'Connecting'
     * is NOT a verdict either — the engine is still resolving,
     * so the "did not connect" dialog must not open over it.
     * Keep re-reading on a bounded poll (1 s × up to ~30 s)
     * until the engine resolves: Connected paints Connected;
     * a confirmed failed/idle reading falls through to the
     * dialog with the true reason; a still-Connecting engine
     * at the bound keeps its Connecting word and gets a note,
     * never the dialog. */
    if (rs && rs.word === 'Connecting' && togglePhase === 'connect') {
      const rereadDeadline = Date.now() + 30000;
      while (rs && rs.word === 'Connecting' && Date.now() < rereadDeadline) {
        await new Promise(r => setTimeout(r, 1000));
        rs = await resolveFromRealState(engine, togglePhase);
      }
      if (rs && rs.word === 'Connecting') {
        showSvcNote((ENGINE_LABEL[engine] || 'Engine') + ' is still connecting — its state has not resolved yet.');
        refreshRailStates(); refreshConnectBar();
        return;
      }
    }
    const live = !!(rs && rs.running) || isConnectedWord(engineState.get(engine));
    if (live) {
      showSvcNote((ENGINE_LABEL[engine] || 'Engine') + ' is connected' +
        (togglePhase === 'disconnect' ? ' — the disconnect did not take effect.' : '.'));
    } else if (togglePhase === 'disconnect') {
      showSvcError(new Error((ENGINE_LABEL[engine] || 'Engine') + ' disconnect failed' +
        (rs && rs.detail ? ' — ' + rs.detail : '') + '.'));
    } else if (rs && rs.unconfirmed) {
      showSvcError(new Error((ENGINE_LABEL[engine] || 'Engine') +
        ' did not connect — its state could not be confirmed after the failure.'));
    } else {
      showEmergencyAlternatives(engine, new Error(userFacingFailureText(engine, e, rs)));
    }
  }
  refreshRailStates(); refreshConnectBar();
}

/* ---------- note/error bar (BUILD 2050, R-04) ----------
 * The tri-state service bar is RETIRED: the host IS the app,
 * so there is no second process whose health needs painting
 * and no Install flow (svc:status / svc:install are gone with
 * the pipe). What remains of the bar is its note/error role —
 * sticky engine errors and notes (showSvcError / showSvcNote)
 * and the blocked alert — plus the Account page's host row,
 * which states the one host fact a painted page proves: this
 * app process (the host) is running. */
let svcStickyError = null, svcStickyNote = null;
function refreshServiceBar() {
  const bar = document.getElementById('svcbar');
  const word = document.getElementById('svcword');
  const acctSvc = document.getElementById('acct-svc');
  const acctSvcVal = document.getElementById('acct-svc-val');
  if (acctSvc) acctSvc.textContent = 'Running (the host is this app process).';
  if (acctSvcVal) acctSvcVal.style.display = 'none';
  if (!bar || !word) return;
  if (blockedAlertOn) { word.textContent = BLOCKED_ALERT_TEXT; bar.classList.add('show'); return; }
  if (svcStickyError) { word.textContent = svcStickyError; bar.classList.add('show'); return; }
  if (svcStickyNote) { word.textContent = svcStickyNote; bar.classList.add('show'); return; }
  bar.classList.remove('show');
}
function showSvcError(e) {
  /* BUILD 2053 (A2): EVERY error shown here is normalised
   * centrally through stripTransportText — no caller needs
   * an individual edit for IPC wrappers / 'svc:call' /
   * verb plumbing to stay off the user surface. */
  const text = 'Ember: ' + stripTransportText(e && e.message ? e.message : String(e == null ? '' : e));
  // BUILD 2044 (F4 dedupe): the SAME error text is one notice,
  // however many paths re-report it (connect catch, per-poll
  // re-reporting, service events) — re-presenting it changes
  // nothing visible and reads as spam. A different text, or the
  // same text after the state changed (bar was cleared), shows
  // normally.
  if (svcStickyError === text) return;
  svcStickyError = text;
  const bar = document.getElementById('svcbar');
  const word = document.getElementById('svcword');
  if (word) word.textContent = svcStickyError;
  if (bar) bar.classList.add('show');
}
function showSvcNote(text) {
  svcStickyNote = String(text);
  const bar = document.getElementById('svcbar');
  const word = document.getElementById('svcword');
  if (word && !svcStickyError) word.textContent = svcStickyNote;
  if (bar) bar.classList.add('show');
}
async function checkUpdate() {
  const word = document.getElementById('update-word');
  // BUILD 2048 (scan F-17): the bridge call used to be awaited
  // bare — a rejection (bridge down, IPC failure) became an
  // unhandled rejection with ZERO user feedback. It is wrapped
  // now, and a failure is shown in the update word AND the
  // service note bar.
  let r;
  try {
    r = await window.ember.updater.check();
    if (!r) throw new Error('the updater bridge returned no answer');
  } catch (e) {
    const msg = 'Update check failed: ' + (e && e.message ? e.message : String(e));
    if (word) word.textContent = msg;
    showSvcNote(msg);
    return;
  }
  if (r.available) {
    if (word) word.textContent = `Version ${r.version} is available (${r.name}).`;
    if (await emberConfirm(`Ralysnd Ember ${r.version} is available. Open the download page?`)) window.ember.openExternal(r.url);
  } else if (word) word.textContent = r.reason || 'You are up to date.';
  // The Settings "Check for updates" row shows the outcome too.
  document.querySelectorAll('#app .srow').forEach(row => {
    const label = ((row.querySelector('.t') || {}).textContent || '');
    const val = row.querySelector('.val');
    if (val && /check for updates/i.test(label)) val.textContent = r.available ? (r.version + ' available ›') : 'Up to date ›';
  });
}

async function boot() {
  templates = await (await fetch('templates.json')).json();
  meta = await window.ember.meta();
  store = await window.ember.store.get();
  window.__emberSettings = store.settings || {};
  window.__appRoot = meta.appRoot || null;
  if (meta.shoot && !(store.profiles || []).length) {
    // BUILD 2045 (scan F-5): the shoot-mode demo seeding is
    // IN-MEMORY ONLY. It used to persist the demo profiles and
    // the demo selection into the real store, so a diagnostic
    // --shoot launch on a fresh profile injected fake servers
    // into the owner's store. Nothing here is written back;
    // the main process additionally refuses 'profiles' /
    // 'selectedProfileId' writes in shoot mode as a backstop.
    store.profiles = DEMO_PROFILES; store.selectedProfileId = 'demo-1'; store.selectedEngine = 'mozilla';
  }
  if (meta.shoot) {
    // The connected demo state lives only on its own screen,
    // in the rail as in the page (set per render below).
    window.__shootConnected = true;
  }
  wireServiceEvents();
  // Boot reconciliation (audit W3): adopt whatever engines the
  // host already holds — with the same proofs as a fresh connect
  // (controllers.reconcile). In 2049 this ran when the service
  // first reported running via a service.state event; the 2050
  // host emits no such event (SCAN R2-02: the __onServiceState
  // chain is retired), so boot calls maybeReconcile directly at
  // its end — the host IS the app, already running by then.
  let reconciled = false;
  /* BUILD 2055 (B2): the adoption promise — maybeReconcile's
   * inner chain (reconcile + the autoConnect follow-on), captured
   * so boot's tail can await its FULL settlement before the
   * kill-switch reconcile makes its disarm decision. Adoption
   * stamps Connected asynchronously inside that chain; deciding
   * stale-vs-live before it lands could disarm the switch under
   * a live adopted session (fail-open, silently). */
  let adoptionPromise = Promise.resolve();
  const maybeReconcile = data => {
    if (reconciled || !data || data.state !== 'running') return;
    reconciled = true;
    const wgProfileNames = (store.profiles || []).filter(p => p.engine === 'wireguard')
      .map(p => p.name || p.id);
    adoptionPromise = reconcile({ wgProfileNames, proxyMode: settingGet('tunMode') === false,
      sessionEngine: store.selectedEngine }).then(async () => {
      // settings.autoConnect consumer: connect the selected engine
      // once at boot, only when nothing was adopted live.
      if (settingGet('autoConnect') && !engineState.anyLive()) {
        await toggleConnect(store.selectedEngine || 'mozilla').catch(() => {});
      }
    }).catch(() => {});
  };
  engineState.on((eng, word) => {
    // FIX-ROUND5 adoption: a connect can start from its engine page,
    // hash navigation, a menu, the emergency walk, auto-connect or
    // boot adoption — none of which touch store.selectedEngine (only
    // rail rows and profile selection did). When an engine reaches
    // Connected and the selection names another engine, adopt the
    // connected one (in memory + persisted) so Home, the Settings
    // engine section, the tray shortcut and auto-connect follow the
    // engine that is actually live. EngineState.set only fires on a
    // word change, so this is a transition INTO Connected; the
    // differs-guard keeps it loop-free and disconnect changes nothing.
    if (eng && isConnectedWord(word) && store.selectedEngine !== eng) {
      store.selectedEngine = eng;
      window.ember.store.set('selectedEngine', eng);
    }
    // BUILD 2044 (F5 fidelity): the Home corner SESSION clock —
    // start on the transition into Connected, clear on the way
    // out. (A boot-adopted session starts counting at adoption.)
    if (eng) {
      if (isConnectedWord(word)) { if (!sessionStartByEngine[eng]) sessionStartByEngine[eng] = Date.now(); }
      else delete sessionStartByEngine[eng];
    }
    refreshRailStates(); refreshConnectBar();
    // FIX-ROUND5 hero coherence: on an engine page, re-compose ONLY
    // the hero status sentence from the cached suffix (no full
    // paintEnginePage — that would disturb page-local UI such as
    // the UR country chips). Home is deliberately NOT re-composed
    // here: its hero is .heroword/.herosub, already repainted live
    // by refreshConnectBar above, and it has no .hero .sub element.
    if (ENGINES.includes(currentScreen)) setHeroSub();
  });
  engineState.on(() => blockedWatcher.sync());
  blockedWatcher.sync();
  /* BUILD 2055 (WS3): the kill-switch arm hook — a covered
   * engine stamping Connected arms the switch when the setting
   * is on (boot adoption included: the listener is registered
   * before maybeReconcile runs below). Nothing anywhere in the
   * shell disarms on a state transition: an unexpected drop
   * keeps the protection, and only toggleConnect's user-intent
   * disconnect paths and the Settings toggle release it (the
   * driver at the top of this file). */
  engineState.on((eng, word) => { if (eng && isConnectedWord(word)) killSwitchArm(eng).catch(() => {}); });
  // Home corner SESSION clock tick (1 s): repaints only the time
  // span when Home is on screen with a live session.
  telemetryEvery(() => {
    const t = document.querySelector('.cs-sess-time');
    if (!t) return;
    const eng = engineOf(currentScreen);
    const start = eng ? sessionStartByEngine[eng] : null;
    t.textContent = start ? fmtElapsed(Date.now() - start) : '00:00:00';
  }, 1000);
  window.addEventListener('hashchange', render);
  const dismiss = document.getElementById('svcdismiss');
  if (dismiss) dismiss.onclick = () => {
    svcStickyError = null; svcStickyNote = null;
    if (blockedAlertOn) { blockedAlertOn = false; blockedWatcher.dismiss(); }
    refreshServiceBar();
  };
  // Maximize glyph follows main-process window state pushes.
  if (window.ember.onMaximizedChange) window.ember.onMaximizedChange(m => setMaxGlyph(!!m));
  // Global shortcut (UI-S-B2 task 9): main sends app:shortcutToggle
  // when Ctrl+Alt+E is registered (settings.globalShortcut) — it
  // toggle-connects the currently selected engine, same path as
  // the pill.
  if (window.ember.onShortcutToggle) {
    window.ember.onShortcutToggle(() => { toggleConnect(store.selectedEngine || 'mozilla'); });
  }
  // App lock gate: blocks before the first render when armed.
  await appLockGate();
  render();
  // Boot-only background duties (no timers): the daily problem
  // report (task 6) and the on-launch subscription refresh (task 5).
  maybeDailyReport().catch(() => {});
  refreshSubscriptionsOnBoot().catch(() => {});
  // BUILD 2050 (R-04): there is no service to wait for — the
  // host IS the app, so boot reconciliation runs at once.
  maybeReconcile({ state: 'running' });
  /* BUILD 2055 (B2): the kill-switch stale-release decision is
   * made ONLY after adoption has fully settled (await
   * adoptionPromise) — an adopted covered session must already
   * carry its Connected stamp when killSwitchReconcileOnBoot
   * looks, or the reconcile would release the switch under a
   * live session. killSwitchReconcileOnBoot keeps its own
   * semantics: a state error is logged, never a disarm on
   * uncertainty. Nothing follows this in boot, so awaiting
   * inline delays nothing else. */
  await adoptionPromise;
  await killSwitchReconcileOnBoot().catch(() => {});
}
boot().catch(e => { document.getElementById('app').textContent = 'Failed to start: ' + e.message; });
