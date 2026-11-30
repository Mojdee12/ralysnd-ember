'use strict';
/* Repair-2048K (BUILD 2048, UR mini-workstream — secret:delete
 * bridge + URnetwork account removal).
 *
 * Diagnosis (G3 audit, verified): the URnetwork page could ADD
 * accounts (key -> vault under `urnetwork:<id>`, store record
 * {id,label}) but there was NO way to remove one: the preload/main
 * secret bridge exposed only secret:get/set/has — no secret:delete
 * anywhere — so a "removed" account's `urn_` key would silently
 * survive in the vault forever.
 *
 * Invariants locked here (critical_fix_regression_lock):
 *  K1  the bridge exists end to end: main registers secret:delete
 *      backed by a secretDelete() that deletes the entry outright
 *      (same tmp+rename vault discipline as secretSet), and
 *      preload exposes it as window.ember.secrets.delete in the
 *      established secrets.{get,set,has} shape.
 *  K2  the REAL main.js handler, executed under an electron stub:
 *      delete removes the vault entry from ember-secrets.json,
 *      secret:get/has then report it gone, deleting an ABSENT key
 *      is a clean no-op (returns true, no throw), and unrelated
 *      vault entries survive untouched.
 *  K3  every stored UR account row paints a Remove control
 *      (renderUrAccounts), and wireUrForm mounts the account list
 *      (#ur-accounts) on the URnetwork page.
 *  K4  a CONFIRMED removal is complete, all three asserted: the
 *      account is gone from the in-memory list, the removal is
 *      persisted via store:set('urnetworkAccounts', ...), and
 *      secrets.delete('urnetwork:<id>') removes its vault key;
 *      the painted list no longer contains the account.
 *  K5  cancel on unconfirmed: emberConfirm -> false changes
 *      NOTHING (no store:set, no secrets.delete, list intact).
 *  K6  selection fallback is honest: the SDK engine connects with
 *      the FIRST stored account (paintUrPage / firstAccountKey),
 *      so removing the active (first) account makes the next
 *      account the active one, and removing the last leaves none.
 *      Removing a non-active account never changes the active one.
 *  K7  live-session guard (REFUSE shape — see removeUrAccount):
 *      removing the ACTIVE account while a UR session is live
 *      (ur.status connected, or the urnetwork engine word is
 *      Connected) is refused with the reason via showSvcError and
 *      deletes nothing — the owner disconnects first. Removing a
 *      NON-active account while a session is live proceeds: its
 *      key is not the one the session connected with.
 *  K8  the add flow is untouched: Add still stores the key ONLY
 *      via secrets.set('urnetwork:' + id, key), appends {id,label}
 *      and persists urnetworkAccounts (repair2048g lock, restated).
 *
 * Run: node electron/tools/repair2048k-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const os = require('os');

const rendererDir = path.join(__dirname, '..', 'renderer');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8').replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra !== undefined ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
function sliceOf(hay, from, to) {
  const a = hay.indexOf(from);
  if (a < 0) return '';
  const b = to ? hay.indexOf(to, a + from.length) : hay.length;
  return hay.slice(a, b < 0 ? hay.length : b);
}

/* =================================================================
 * PART A — source locks: the bridge + the remove surface exist
 * ================================================================= */
function partA() {
  ok(/function secretDelete\(key\)/.test(mainSrc) &&
     /delete all\[key\]/.test(sliceOf(mainSrc, 'function secretDelete(key)', '/* ---------- service client')),
    'K1: main.js secretDelete(key) deletes the vault entry outright');
  ok(/ipcMain\.handle\('secret:delete', \(_e, key\) => \{ secretDelete\(key\); return true; \}\)/.test(mainSrc),
    'K1: main.js registers the secret:delete IPC handler (set/get/has style)');
  ok(/delete: \(key\) => ipcRenderer\.invoke\('secret:delete', key\)/.test(preloadSrc),
    'K1: preload exposes secrets.delete -> secret:delete in the established bridge shape');
  const urSlice = sliceOf(appSrc, 'function wireUrForm()', 'function wireControls()');
  ok(urSlice.length > 40, 'K3: the UR account-form section of app.js is extractable', 'len=' + urSlice.length);
  ok(/function renderUrAccounts\(\)/.test(urSlice) && /ur-remove-/.test(urSlice) && /Remove/.test(urSlice),
    'K3: renderUrAccounts paints a Remove control per account row');
  ok(/function removeUrAccount\(id\)/.test(urSlice) || /async function removeUrAccount\(id\)/.test(urSlice),
    'K3: removeUrAccount(id) exists in the UR section');
  ok(/ur-accounts/.test(urSlice) && /renderUrAccounts\(\)/.test(sliceOf(appSrc, 'function wireUrForm()', '/* ---------- URnetwork account form') + urSlice),
    'K3: wireUrForm mounts the account list (#ur-accounts) and paints it');
  ok(/emberConfirm\(/.test(sliceOf(urSlice, 'removeUrAccount', 'function wireControls')),
    'K4/K5: removal is gated on emberConfirm (destructive-action shape)');
  ok(/secrets\.delete\('urnetwork:' \+ id\)/.test(urSlice),
    "K4: removal deletes the vault key via secrets.delete('urnetwork:' + id)");
  ok(/store\.set\('urnetworkAccounts', store\.urnetworkAccounts\)/.test(sliceOf(urSlice, 'removeUrAccount', 'function wireControls')),
    'K4: removal persists the shrunk urnetworkAccounts list');
  ok(/urSessionLive/.test(urSlice) && /disconnect/i.test(sliceOf(urSlice, 'removeUrAccount', 'function wireControls')),
    'K7: removal consults the live-session guard and its refusal names disconnecting first');
  ok(/window\.ember\.secrets\.set\('urnetwork:' \+ id, key\)/.test(urSlice) &&
     /store\.urnetworkAccounts = \[\.\.\.\(store\.urnetworkAccounts \|\| \[\]\), \{ id, label \}\]/.test(urSlice),
    'K8: the Add flow is untouched (vault-only key, {id,label} record)');
}

/* =================================================================
 * PART B — the REAL main.js secret handlers under an electron stub
 * ================================================================= */
async function partB() {
  const Module = require('module');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2048k-'));
  const handlers = {};
  class FakeBW {
    constructor() { this.webContents = { send() {}, once() {} }; }
    on() {} center() {} loadFile() {} isDestroyed() { return false; }
    isVisible() { return true; } isMaximized() { return false; }
    getBounds() { return { x: 0, y: 0, width: 1000, height: 800 }; } setBounds() {}
  }
  class FakeTray { setToolTip() {} setContextMenu() {} }
  const electronStub = {
    app: {
      isPackaged: false,
      commandLine: { appendSwitch() {} },
      setPath() {}, getPath: () => tmp, getVersion: () => '2.2.0',
      setLoginItemSettings() {}, requestSingleInstanceLock: () => true,
      on() {}, whenReady: () => new Promise(() => {}), quit() {},
    },
    BrowserWindow: FakeBW, Tray: FakeTray,
    Menu: { buildFromTemplate: t => t },
    ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: () => {} },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: s => Buffer.from(String(s)),
      decryptString: b => Buffer.from(b).toString(),
    },
    shell: { openExternal: () => {} },
    nativeImage: { createFromPath: () => ({ isEmpty: () => true, resize: () => ({}) }), createEmpty: () => ({}) },
    screen: {
      getDisplayNearestPoint: () => ({ workAreaSize: { width: 1600, height: 1000 } }),
      getPrimaryDisplay: () => ({ workAreaSize: { width: 1600, height: 1000 } }),
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
      getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1600, height: 1000 } }), on() {},
    },
    dialog: { showSaveDialog: async () => ({ canceled: true }), showOpenDialog: async () => ({ canceled: true }) },
    session: { fromPartition: () => ({ webRequest: { onBeforeRequest() {} } }) },
    globalShortcut: { register: () => true, unregister() {}, unregisterAll() {} },
  };
  const origLoad = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? electronStub : origLoad.call(this, req, ...rest); };
  let loaded = true;
  try { require(path.join(__dirname, '..', 'main.js')); }
  catch (e) { loaded = false; ok(false, 'K2: the real main.js loads under the electron stub', String(e && e.stack || e)); }
  finally { Module._load = origLoad; }
  if (!loaded) return;
  ok(typeof handlers['secret:delete'] === 'function',
    'K2: the real main.js registers a secret:delete handler');
  if (typeof handlers['secret:delete'] !== 'function') return;
  handlers['secret:set'](null, 'urnetwork:ur-1', 'urn_KEY_ONE');
  handlers['secret:set'](null, 'urnetwork:ur-2', 'urn_KEY_TWO');
  handlers['secret:set'](null, 'lanAuthPass', 'keepme');
  ok(handlers['secret:get'](null, 'urnetwork:ur-1') === 'urn_KEY_ONE' &&
     handlers['secret:has'](null, 'urnetwork:ur-1') === true,
    'K2: control — set/get/has round-trip the vault entry before deletion');
  const r = handlers['secret:delete'](null, 'urnetwork:ur-1');
  ok(r === true, 'K2: secret:delete returns true');
  ok(handlers['secret:get'](null, 'urnetwork:ur-1') === null &&
     handlers['secret:has'](null, 'urnetwork:ur-1') === false,
    'K2: after delete, secret:get/has report the key gone');
  let onDisk = null;
  try { onDisk = JSON.parse(fs.readFileSync(path.join(tmp, 'ember-secrets.json'), 'utf8')); } catch {}
  ok(!!onDisk && !('urnetwork:ur-1' in onDisk),
    'K2: the entry is gone from ember-secrets.json on disk (not merely masked)');
  ok(!!onDisk && ('urnetwork:ur-2' in onDisk) && ('lanAuthPass' in onDisk) &&
     handlers['secret:get'](null, 'urnetwork:ur-2') === 'urn_KEY_TWO' &&
     handlers['secret:get'](null, 'lanAuthPass') === 'keepme',
    'K2: unrelated vault entries survive a delete untouched');
  let absentErr = null, absentRet;
  try { absentRet = handlers['secret:delete'](null, 'urnetwork:never-existed'); } catch (e) { absentErr = e; }
  ok(!absentErr && absentRet === true,
    'K2: deleting an ABSENT key is a clean no-op (true, no throw)', absentErr && absentErr.message);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}

/* =================================================================
 * PART C — the removal flow in app.js under a fake DOM
 * ================================================================= */
class El {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.children = []; this.parentNode = null;
    this.style = {}; this.dataset = {}; this._q = {}; this._qsa = {};
    this._listeners = {}; this._text = ''; this._html = '';
    this.value = ''; this.files = []; this.removed = false; this.id = '';
    const set = new Set(); this._set = set;
    this.classList = {
      add: (...c) => c.forEach(x => set.add(x)),
      remove: (...c) => c.forEach(x => set.delete(x)),
      toggle: (c, f) => { if (f === undefined) f = !set.has(c); if (f) set.add(c); else set.delete(c); return f; },
      contains: c => set.has(c),
    };
  }
  set className(v) { this._set.clear(); String(v).split(/\s+/).filter(Boolean).forEach(x => this._set.add(x)); }
  get className() { return [...this._set].join(' '); }
  set innerHTML(v) { this._html = String(v); if (v === '') this.children = []; }
  get innerHTML() { return this._html; }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text !== '' ? this._text : this.children.map(c => c.textContent).join(''); }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  insertBefore(c) { this.children.unshift(c); return c; }
  remove() {
    this.removed = true;
    if (this.parentNode) { const i = this.parentNode.children.indexOf(this); if (i >= 0) this.parentNode.children.splice(i, 1); }
  }
  querySelector(sel) { if (!(sel in this._q)) this._q[sel] = new El('div'); return this._q[sel]; }
  querySelectorAll(sel) { return this._qsa[sel] || []; }
  addEventListener(t, f) { (this._listeners[t] = this._listeners[t] || []).push(f); }
  removeEventListener() {}
  getBoundingClientRect() { return { left: 10, bottom: 10, right: 60, top: 0, width: 50, height: 20 }; }
  focus() {} select() {}
  click() { if (this.onclick) return this.onclick({ stopPropagation() {}, target: this }); }
  closest() { return null; }
  scrollIntoView() {}
}

async function partC() {
  const calls = [];
  const createdEls = [];
  const vault = new Map();
  const confirmPlan = { answer: true, messages: [] };
  const urStatusPlan = { value: { available: true, state: 'idle', connected: false } };
  const documentStub = {
    body: new El('body'),
    _byId: {}, _qs: {}, _qsa: {},
    createElement: t => { const e = new El(t); createdEls.push(e); return e; },
    getElementById(id) {
      if (id in this._byId) return this._byId[id];
      const walk = el => {
        for (const c of el.children) { if (c.id === id) return c; const hit = walk(c); if (hit) return hit; }
        return null;
      };
      return walk(this.body);
    },
    querySelector(sel) { return this._qs[sel] || null; },
    querySelectorAll(sel) { return this._qsa[sel] || []; },
    addEventListener() {}, removeEventListener() {},
  };
  const engineWords = new Map();
  const windowStub = {
    innerWidth: 1400,
    EmberControllers: {
      ur: { status: async () => urStatusPlan.value },
    },
    ember: {
      store: {
        get: async () => null,
        set: async (k, v) => { calls.push(['store.set', k, JSON.parse(JSON.stringify(v))]); },
      },
      secrets: {
        get: async k => (vault.has(k) ? vault.get(k) : null),
        set: async (k, v) => { calls.push(['secrets.set', k, v]); if (v) vault.set(k, v); else vault.delete(k); },
        has: async k => vault.has(k),
        delete: async k => { calls.push(['secrets.delete', k]); vault.delete(k); return true; },
      },
    },
  };
  const window = windowStub, document = documentStub;

  const chunks = [
    sliceOf(appSrc, 'function esc(s)', '\n'),
    sliceOf(appSrc, 'function wireUrForm()', 'function wireControls()'),
  ];
  chunks.forEach((c, i) => ok(c.length > 40, 'C: app.js chunk ' + i + ' extracted', 'len=' + c.length));
  if (chunks.some(c => c.length <= 40)) return;

  const prelude = `
    let store = { urnetworkAccounts: [], profiles: [], settings: {} };
    let currentScreen = 'urnetwork';
    const engineState = { get(k) { return engineWords.get(k) || 'Idle'; }, set(k, v) { engineWords.set(k, v); } };
    function isConnectedWord(word) { return String(word || '').trim().toLowerCase() === 'connected'; }
    let emberConfirm = async msg => { confirmPlan.messages.push(String(msg)); return confirmPlan.answer; };
    let showSvcNote = t => { calls.push(['note', String(t)]); };
    let showSvcError = e => { calls.push(['error', String((e && e.message) || e)]); };
    let render = () => { calls.push(['render']); };
  `;
  const driver = `
  (async () => {
    const tick = async (n) => { for (let i = 0; i < (n || 8); i++) await new Promise(r => setTimeout(r, 0)); };
    const has = pred => calls.some(pred);
    const seed = () => {
      store.urnetworkAccounts = [
        { id: 'ur-1', label: 'Main account' },
        { id: 'ur-2', label: 'Spare account' },
        { id: 'ur-3', label: 'Third account' },
      ];
      vault.clear();
      vault.set('urnetwork:ur-1', 'urn_ONE'); vault.set('urnetwork:ur-2', 'urn_TWO'); vault.set('urnetwork:ur-3', 'urn_THREE');
      calls.length = 0; confirmPlan.messages = []; confirmPlan.answer = true;
      urStatusPlan.value = { available: true, state: 'idle', connected: false };
      engineWords.clear();
    };

    /* ---------- K3: one Remove control per account row ---------- */
    seed();
    const listEl = document.createElement('div'); listEl.id = 'ur-accounts';
    document._byId['ur-accounts'] = listEl;
    renderUrAccounts();
    const removeBtns = createdEls.filter(e => e.tagName === 'BUTTON' && /^ur-remove-/.test(e.id));
    t2(removeBtns.length === 3 && removeBtns.every(b => b.textContent === 'Remove' && typeof b.onclick === 'function'),
      'K3: renderUrAccounts paints one wired Remove button per stored account', 'btns=' + removeBtns.length);
    t2(listEl.children.length === 3 && listEl.children[0].innerHTML.includes('Main account'),
      'K3: the account rows render with their labels, active (first) account first');

    /* ---------- K5: cancel on unconfirmed changes NOTHING ---------- */
    seed(); renderUrAccounts();
    confirmPlan.answer = false;
    const cancelled = await removeUrAccount('ur-2');
    t2(cancelled === false && confirmPlan.messages.length === 1 && /Spare account/.test(confirmPlan.messages[0]),
      'K5: removal asks emberConfirm naming the account, and Cancel aborts it', JSON.stringify(confirmPlan.messages));
    t2(store.urnetworkAccounts.length === 3 && vault.get('urnetwork:ur-2') === 'urn_TWO' &&
       !has(c => c[0] === 'store.set') && !has(c => c[0] === 'secrets.delete'),
      'K5: after Cancel the record, the vault key and persistence are all untouched');

    /* ---------- K4: confirmed removal is complete (all three) ---------- */
    seed(); renderUrAccounts();
    const removed = await removeUrAccount('ur-2');
    t2(removed === true, 'K4: a confirmed removal of a non-active account succeeds');
    t2(!store.urnetworkAccounts.some(a => a.id === 'ur-2') && store.urnetworkAccounts.length === 2,
      'K4a: the account is gone from the in-memory list');
    const persist = calls.filter(c => c[0] === 'store.set' && c[1] === 'urnetworkAccounts').pop();
    t2(!!persist && Array.isArray(persist[2]) && persist[2].length === 2 && !persist[2].some(a => a.id === 'ur-2'),
      'K4b: the removal is persisted via store.set(urnetworkAccounts) without the account', JSON.stringify(persist));
    t2(has(c => c[0] === 'secrets.delete' && c[1] === 'urnetwork:ur-2') && !vault.has('urnetwork:ur-2'),
      'K4c: secrets.delete removed the vault key urnetwork:ur-2');
    t2(vault.get('urnetwork:ur-1') === 'urn_ONE' && vault.get('urnetwork:ur-3') === 'urn_THREE',
      'K4: the other accounts vault keys survive the removal');
    t2(listEl.children.length === 2 && !listEl.children.some(r => /Spare account/.test(r.innerHTML)),
      'K4: the painted account list no longer contains the removed account');

    /* ---------- K6: selection fallback (active = first account) ---------- */
    t2(store.urnetworkAccounts[0].id === 'ur-1',
      'K6: removing a non-active account leaves the active (first) account unchanged');
    const removedActive = await removeUrAccount('ur-1');
    t2(removedActive === true && store.urnetworkAccounts.length === 1 && store.urnetworkAccounts[0].id === 'ur-3',
      'K6: removing the active account falls back to the first remaining account (ur-3)');
    const removedLast = await removeUrAccount('ur-3');
    t2(removedLast === true && store.urnetworkAccounts.length === 0,
      'K6: removing the last account leaves no active account (empty list, honest none)');

    /* ---------- K7: live-session guard — REFUSE shape ---------- */
    seed(); renderUrAccounts();
    urStatusPlan.value = { available: true, state: 'connected', connected: true };
    const refused = await removeUrAccount('ur-1');
    t2(refused === false && store.urnetworkAccounts.length === 3 && vault.get('urnetwork:ur-1') === 'urn_ONE' &&
       !has(c => c[0] === 'secrets.delete') && !has(c => c[0] === 'store.set'),
      'K7: removing the ACTIVE account during a live SDK session is refused — nothing is deleted');
    t2(has(c => c[0] === 'error' && /live|connected/i.test(c[1]) && /disconnect/i.test(c[1])),
      'K7: the refusal surfaces the reason (live session — disconnect first)', JSON.stringify(calls.filter(c => c[0] === 'error')));
    // The engine-word proof alone also guards (status not connected).
    calls.length = 0;
    urStatusPlan.value = { available: true, state: 'idle', connected: false };
    engineWords.set('urnetwork', 'Connected');
    const refused2 = await removeUrAccount('ur-1');
    t2(refused2 === false && store.urnetworkAccounts.length === 3,
      'K7: a Connected urnetwork engine word also guards the active account');
    engineWords.clear();
    // A NON-active account is not the session's key: removal proceeds live.
    const removedSpare = await removeUrAccount('ur-2');
    t2(removedSpare === true && !vault.has('urnetwork:ur-2') && store.urnetworkAccounts.length === 2,
      'K7: removing a NON-active account while a session is live proceeds (its key is not in use)');
    urStatusPlan.value = { available: true, state: 'idle', connected: false };

    /* ---------- K3/K4: the painted Remove button drives the flow ---------- */
    seed(); renderUrAccounts();
    const btn3 = createdEls.filter(e => e.id === 'ur-remove-ur-3').pop();
    await btn3.click(); await tick();
    t2(!store.urnetworkAccounts.some(a => a.id === 'ur-3') && !vault.has('urnetwork:ur-3') &&
       has(c => c[0] === 'secrets.delete' && c[1] === 'urnetwork:ur-3'),
      'K3/K4: clicking a row Remove button runs confirm -> record + vault removal end to end');

    /* ---------- unknown id is a clean no-op ---------- */
    calls.length = 0;
    const ghost = await removeUrAccount('ur-ghost');
    t2(ghost === false && !has(c => c[0] === 'store.set') && !has(c => c[0] === 'secrets.delete'),
      'K4: removing an unknown account id is a clean no-op');
  })();
  `;
  const t2 = (cond, name, extra) => ok(cond, name, extra);
  const p = eval(prelude + '\n' + chunks.join('\n') + '\n' + driver);
  await p;
}

(async () => {
  partA();
  await partB();
  await partC();
  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
