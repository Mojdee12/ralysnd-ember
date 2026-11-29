'use strict';
/* probe2044 — the truth probe for BUILD 2044 (Workstream B).
 *
 * Drives the REAL shell (electron . — real main.js / preload.js /
 * renderer) over CDP (--remote-debugging-port, launched by
 * run-probe2044.sh) with TRUSTED input (Input.dispatchMouseEvent).
 * The service behind it is probe2044-stub.cjs (EMBER_SERVICE_ADDR)
 * or nothing at all (service-absent scenario).
 *
 * Scenarios:
 *   pages    sweep every screen; per-page uncaught/console errors,
 *            geometry (stage vs viewport, off-frame elements,
 *            Settings column metrics), screenshots at 1280x720,
 *            Mozilla surface assertions, win-min/win-max EFFECTS
 *            via the CDP Browser domain.
 *   spam     Psiphon connect against tun.state stuck at idle;
 *            count distinct user-visible error notices over 30 s.
 *   race     proc.state flips running->exited(code 2) at 300 ms;
 *            a Mozilla connect must fail at waitProcRunning with
 *            the exit code, never at waitTunUp.
 *   bootspam no user action for 30 s (service absent); count
 *            distinct visible error surfaces (bar/dialogs/acct row).
 *   close    click #win-close with trusted input; success = the
 *            page target disappears (runner also checks the
 *            electron process exits).
 *
 * Output: one JSON document on stdout (also written to --out). */
const fs = require('fs');
const path = require('path');

const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
}
const PORT = Number(args.port || 9333);
const SCENARIO = args.scenario || 'pages';
const SIZE = args.size || '1280x720';
const SHOTS = args.shots || 'none';
const OUT = args.out || '';
const SCREENS = ['home', 'home-connected', 'v2ray', 'mozilla', 'lantern',
  'wireguard', 'warp', 'emberwarp', 'masque', 'psiphon', 'openvpn',
  'urnetwork', 'servers', 'settings', 'account', 'logs'];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const report = { scenario: SCENARIO, size: SIZE, startedAt: new Date().toISOString() };

async function fetchJson(url) {
  const res = await fetch(url);
  return res.json();
}

class CDP {
  constructor(ws) {
    this.ws = ws; this.nextId = 1; this.pending = new Map(); this.handlers = [];
    ws.addEventListener('message', ev => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id); this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      } else if (msg.method) {
        for (const h of this.handlers) { try { h(msg); } catch {} }
      }
    });
  }
  send(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
      setTimeout(() => { if (this.pending.delete(id)) reject(new Error('CDP timeout: ' + method)); }, 30000);
    });
  }
  on(fn) { this.handlers.push(fn); }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      throw new Error('eval failed: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
    }
    return r.result ? r.result.value : undefined;
  }
}

async function connectWs(url) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  return new CDP(ws);
}

async function connectTarget() {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    try {
      const list = await fetchJson(`http://127.0.0.1:${PORT}/json/list`);
      const t = list.find(x => x.type === 'page' && /index\.html/.test(x.url || ''));
      if (t) {
        const cdp = await connectWs(t.webSocketDebuggerUrl);
        // The Browser domain lives on the browser-level endpoint,
        // not the page session (Electron rejects it there).
        let browser = null;
        try {
          const ver = await fetchJson(`http://127.0.0.1:${PORT}/json/version`);
          if (ver.webSocketDebuggerUrl) browser = await connectWs(ver.webSocketDebuggerUrl);
        } catch { /* window-state checks degrade to glyph evidence */ }
        return { cdp, target: t, browser };
      }
    } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error('page target never appeared on CDP port ' + PORT);
}

const GEOM_EXPR = `(() => {
  const vw = window.innerWidth, vh = window.innerHeight;
  const stage = document.querySelector('.stage');
  const sr = stage ? stage.getBoundingClientRect() : null;
  const R = r => r ? { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) } : null;
  const offenders = [];
  if (stage && sr) {
    for (const el of document.querySelectorAll('#app *')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const eff = { l: Math.max(r.left, sr.left), t: Math.max(r.top, sr.top), r: Math.min(r.right, sr.right), b: Math.min(r.bottom, sr.bottom) };
      if (eff.r <= eff.l || eff.b <= eff.t) continue; // fully clipped by the stage
      if (eff.r > vw + 2 || eff.b > vh + 2 || eff.l < -2 || eff.t < -2) {
        offenders.push({ tag: el.tagName, id: el.id || '', cls: String(el.className || '').slice(0, 48), rect: R({ left: eff.l, top: eff.t, right: eff.r, bottom: eff.b, width: eff.r - eff.l, height: eff.b - eff.t }) });
        if (offenders.length >= 25) break;
      }
    }
  }
  const out = { vw, vh, stage: R(sr),
    stageOverflow: sr ? { right: Math.round(sr.right - vw), bottom: Math.round(sr.bottom - vh) } : null,
    offenders };
  const bar = document.getElementById('svcbar');
  if (bar) { const r = bar.getBoundingClientRect(); out.svcbar = { shown: bar.classList.contains('show'), rect: R(r), text: (document.getElementById('svcword') || {}).textContent || '' }; }
  const content = document.querySelector('.content');
  if (content) out.content = R(content.getBoundingClientRect());
  if (document.querySelector('.setcard')) {
    const scale = sr && sr.width ? sr.width / 1440 : 1;
    const cards = [...document.querySelectorAll('.setcard')].map(c => {
      const r = c.getBoundingClientRect();
      return { l: Math.round((r.left - sr.left) / scale), r: Math.round((r.right - sr.left) / scale), t: Math.round((r.top - sr.top) / scale), h: Math.round(r.height / scale) };
    });
    const lefts = [...new Set(cards.map(c => c.l))].sort((a, b) => a - b);
    const maxR = Math.max(...cards.map(c => c.r));
    const sp = document.querySelector('.content.setpage');
    out.settings = { cards: cards.length, columns: lefts, maxCardRight: maxR,
      contentRightStage: content ? Math.round((content.getBoundingClientRect().right - sr.left) / scale) : null,
      rightGapStagePx: content ? Math.round((content.getBoundingClientRect().right - sr.left) / scale) - maxR : null,
      scrollH: sp ? sp.scrollHeight : null, clientH: sp ? sp.clientHeight : null,
      firstColCards: cards.filter(c => Math.abs(c.l - lefts[0]) < 4).length,
      secondColCards: lefts.length > 1 ? cards.filter(c => Math.abs(c.l - lefts[1]) < 4).length : 0 };
  }
  // BUILD 2044 (F5 fidelity): frame facts — the rail must be
  // gone, the dock present with 9 items, the brand in the top
  // bar, and (on engine pages) no wide connect bar.
  const dock = document.querySelector('.dock');
  out.frame = { rail: !!document.querySelector('.rail'),
    dockItems: document.querySelectorAll('.dockitem').length,
    dockRect: dock ? R(dock.getBoundingClientRect()) : null,
    dockSel: (document.querySelector('.dockitem.sel .nm') || {}).textContent || '',
    brand: !!document.querySelector('.titlebar .brand'),
    bar: !!document.querySelector('#app .bar'),
    cornerStats: !!document.getElementById('cs-session') };
  const wb = {};
  for (const id of ['win-min', 'win-max', 'win-close']) {
    const el = document.getElementById(id);
    if (el) { const r = el.getBoundingClientRect(); wb[id] = { rect: R(r), inOverlay: !!el.closest('#win-controls'), inStage: !!el.closest('.stage'), title: el.title || '' }; }
  }
  out.winbtns = wb;
  return out;
})()`;

const MOZILLA_EXPR = `(() => {
  const card = [...document.querySelectorAll('.gcard')].find(c => /account/i.test((c.querySelector('.head .micro') || {}).textContent || ''));
  const controls = [...document.querySelectorAll('#app .chipbtn, #app .krow .val')].map(el => ({
    text: el.textContent.trim().slice(0, 40), disabled: el.classList.contains('dis'),
    title: el.title || '', wired: typeof el.onclick === 'function' }));
  const acct = document.getElementById('acct-svc');
  return { hero: (document.querySelector('.hero .word') || {}).textContent || '',
    heroSub: (document.querySelector('.hero .sub') || {}).textContent || '',
    accountCard: card ? { tag: (card.querySelector('.tag') || {}).textContent || '', big: (card.querySelector('.big') || {}).textContent || '', line: (card.querySelector('.line') || {}).textContent || '' } : null,
    controls, acctRow: acct ? acct.textContent : null };
})()`;

const SURFACE_EXPR = `(() => {
  const bar = document.getElementById('svcbar');
  const wraps = [...document.querySelectorAll('.ember-dialog-wrap')];
  return { barShown: !!(bar && bar.classList.contains('show')),
    barText: bar && bar.classList.contains('show') ? ((document.getElementById('svcword') || {}).textContent || '') : '',
    dialogs: wraps.length,
    dialogText: wraps.map(w => (w.querySelector('.ember-dialog-msg') || {}).textContent || '').join(' | '),
    engineWord: (() => { const hw = document.querySelector('.heroword'); if (hw) return hw.textContent || '';
      const b = document.querySelector('.hero .sub b'); const t = b ? (b.textContent || '') : '';
      return t ? t.charAt(0).toUpperCase() + t.slice(1) : ''; })(),
    acctRow: (document.getElementById('acct-svc') || {}).textContent || null };
})()`;

async function clickAt(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await sleep(60);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}
async function clickEl(cdp, expr) {
  const r = await cdp.eval(`(() => { const el = ${expr}; if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  if (!r) return false;
  await clickAt(cdp, r.x, r.y);
  return true;
}

async function main() {
  const { cdp, target, browser } = await connectTarget();
  report.targetUrl = target.url;
  const errors = [];
  let screen = 'boot';
  cdp.on(msg => {
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails || {};
      errors.push({ screen, kind: 'exception', text: String((d.exception && (d.exception.description || d.exception.value)) || d.text || '').slice(0, 300) });
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push({ screen, kind: 'console', text: msg.params.args.map(a => String(a.value !== undefined ? a.value : (a.description || ''))).join(' ').slice(0, 300) });
    }
  });
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');

  // Wait for the app to boot into a rendered stage.
  const bootDeadline = Date.now() + 30000;
  for (;;) {
    const ok = await cdp.eval(`!!document.querySelector('.stage')`).catch(() => false);
    if (ok) break;
    if (Date.now() > bootDeadline) throw new Error('app never rendered a .stage');
    await sleep(400);
  }
  await sleep(800);
  report.bootErrors = errors.slice();

  if (SCENARIO === 'pages') {
    // --- window controls first (home), effects via Browser domain ---
    screen = 'home';
    await cdp.eval(`location.hash = '#/home'`);
    await sleep(900);
    const wc = {};
    // DOM-level reachability: count click events the three buttons
    // actually receive, and whether they are trusted (CDP input
    // produces isTrusted events through the real compositor
    // hit-test path in the renderer).
    await cdp.eval(`(() => { window.__wcClicks = {}; window.__wcTrusted = null;
      for (const id of ['win-min', 'win-max', 'win-close']) {
        const el = document.getElementById(id);
        if (el) { window.__wcClicks[id] = 0; el.addEventListener('click', ev => { window.__wcClicks[id]++; window.__wcTrusted = ev.isTrusted; }); }
      } })()`);
    const winForTarget = async () => {
      if (!browser) return { error: 'no browser-level CDP endpoint' };
      try { const w = await browser.send('Browser.getWindowForTarget', { targetId: target.id }); return w.bounds || {}; }
      catch (e) { return { error: String(e.message || e) }; }
    };
    wc.before = await winForTarget();
    const btnRect = async id => cdp.eval(`(() => { const el = document.getElementById('${id}'); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    let p = await btnRect('win-max');
    if (p) { await clickAt(cdp, p.x, p.y); await sleep(800); }
    wc.afterMaxClick = await winForTarget();
    wc.maxGlyphTitle = await cdp.eval(`(document.getElementById('win-max') || {}).title || ''`);
    p = await btnRect('win-max');
    if (p) { await clickAt(cdp, p.x, p.y); await sleep(800); }
    wc.afterRestoreClick = await winForTarget();
    p = await btnRect('win-min');
    if (p) { await clickAt(cdp, p.x, p.y); await sleep(800); }
    wc.afterMinClick = await winForTarget();
    wc.minVisibility = await cdp.eval(`document.visibilityState`).catch(() => 'eval-failed');
    try {
      if (browser) {
        const w = await browser.send('Browser.getWindowForTarget', { targetId: target.id });
        await browser.send('Browser.setWindowBounds', { windowId: w.windowId, bounds: { windowState: 'normal' } });
      }
    } catch { /* best effort restore */ }
    await sleep(500);
    wc.domClicks = await cdp.eval(`window.__wcClicks || null`).catch(() => null);
    wc.domClickTrusted = await cdp.eval(`window.__wcTrusted`).catch(() => null);
    report.winControls = wc;

    // --- page sweep ---
    report.pages = [];
    for (const s of SCREENS) {
      screen = s;
      const mark = errors.length;
      await cdp.eval(`location.hash = '#/${s}'`);
      await sleep(1000);
      const geom = await cdp.eval(GEOM_EXPR).catch(e => ({ evalError: String(e.message || e) }));
      const page = { screen: s, errors: errors.slice(mark), geom };
      if (s === 'mozilla') page.mozilla = await cdp.eval(MOZILLA_EXPR).catch(e => ({ evalError: String(e.message || e) }));
      if (SHOTS !== 'none') {
        try {
          const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
          fs.mkdirSync(SHOTS, { recursive: true });
          fs.writeFileSync(path.join(SHOTS, s + '.png'), Buffer.from(shot.data, 'base64'));
          page.screenshot = s + '.png';
        } catch (e) { page.screenshotError = String(e.message || e); }
      }
      report.pages.push(page);
    }
    report.totalErrors = errors.length;
    report.allErrors = errors;
  }

  if (SCENARIO === 'spam' || SCENARIO === 'race') {
    screen = SCENARIO === 'spam' ? 'psiphon' : 'mozilla';
    await cdp.eval(`location.hash = '#/${screen}'`);
    await sleep(1000);
    // BUILD 2044 (F5 fidelity): the wide connect bar is gone —
    // the engine page's RING is the connect control now.
    const clicked = await clickEl(cdp, `document.querySelector('#app .content .ring.pill') || document.querySelector('#app .ring.pill')`);
    report.clicked = clicked;
    const samples = [];
    const distinctTexts = new Set();
    let notices = 0, prev = { barText: '', dialogs: 0 };
    const dur = SCENARIO === 'spam' ? 30000 : 20000;
    const t0 = Date.now();
    while (Date.now() - t0 < dur) {
      const s = await cdp.eval(SURFACE_EXPR).catch(() => null);
      if (s) {
        samples.push({ t: Date.now() - t0, ...s });
        if (s.barText && s.barText !== prev.barText) { notices++; distinctTexts.add('bar: ' + s.barText); }
        if (s.dialogs > 0 && prev.dialogs === 0) { notices++; distinctTexts.add('dialog: ' + s.dialogText); }
        prev = s;
      }
      await sleep(250);
    }
    report.samples = samples;
    report.noticeCount = notices;
    report.distinctTexts = [...distinctTexts];
    report.finalSurface = samples[samples.length - 1] || null;
    if (SCENARIO === 'race') {
      const all = [...distinctTexts].join('\n');
      report.failAtProcStep = /exited during start \(code 2\)/.test(all);
      report.misleadingTunError = /TUN bridge did not report up/.test(all);
      report.finalEngineWord = report.finalSurface ? report.finalSurface.engineWord : null;
    }
  }

  if (SCENARIO === 'bootspam') {
    const samples = [];
    const surfaces = new Set();
    const t0 = Date.now();
    while (Date.now() - t0 < 30000) {
      const s = await cdp.eval(SURFACE_EXPR).catch(() => null);
      if (s) {
        samples.push({ t: Date.now() - t0, ...s });
        if (s.barShown && s.barText) surfaces.add('bar: ' + s.barText);
        if (s.dialogs > 0) surfaces.add('dialog: ' + s.dialogText);
      }
      await sleep(500);
    }
    // Account row: probe navigation only (no control is actuated).
    screen = 'account';
    await cdp.eval(`location.hash = '#/account'`);
    await sleep(1200);
    const acct = await cdp.eval(SURFACE_EXPR).catch(() => null);
    if (acct && acct.acctRow) surfaces.add('acct: ' + acct.acctRow);
    report.samples = samples;
    report.acctSurface = acct;
    report.distinctSurfaces = [...surfaces];
    report.surfaceCount = surfaces.size;
    report.errors = errors;
  }

  if (SCENARIO === 'close') {
    screen = 'home';
    await cdp.eval(`location.hash = '#/home'`);
    await sleep(800);
    // The app exiting mid-dispatch kills the CDP session — a
    // dispatch error here is itself evidence the click landed.
    let clicked = false;
    try { clicked = await clickEl(cdp, `document.getElementById('win-close')`); }
    catch (e) { clicked = true; report.dispatchNote = 'dispatch interrupted (app exiting): ' + String(e.message || e); }
    report.clicked = clicked;
    let gone = false;
    for (let i = 0; i < 20; i++) {
      await sleep(300);
      try {
        const list = await fetchJson(`http://127.0.0.1:${PORT}/json/list`);
        if (!list.find(x => x.id === target.id)) { gone = true; break; }
      } catch { gone = true; break; } // devtools endpoint itself gone = app exited
    }
    report.targetGone = gone;
  }

  report.finishedAt = new Date().toISOString();
  const json = JSON.stringify(report, null, 1);
  if (OUT) { fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, json); }
  console.log(json);
  process.exit(0);
}

main().catch(e => {
  report.fatal = String(e && e.message || e);
  const json = JSON.stringify(report, null, 1);
  if (OUT) { try { fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, json); } catch {} }
  console.log(json);
  process.exit(1);
});
