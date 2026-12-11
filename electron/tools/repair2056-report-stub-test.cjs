'use strict';
/* BUILD 2056 (WS-C, C4 — the BLOCKING completeness gate) —
 * the problem-report v2 suite. The owner's 2055 report proved
 * the flaw firsthand: buildProblemReport merged ALL log sources
 * and sliced the last 200 globally, so 191/200 lines were xray
 * access records and every decisive line was evicted; the
 * shell/service log never entered the report at all.
 *
 * This suite seeds known marker lines into EVERY source and
 * generates the report through the REAL builder path:
 *   - a temp service.log (+ .old generation) read through the
 *     REAL host reader behind the 'shell.logTail' verb
 *     (host-log.js readServiceLogTail — the exact function
 *     main.js's hostCall and svc:call route to), with a problem
 *     marker buried 600+ lines deep inside access spam and a
 *     general marker in the tail;
 *   - the renderer buffers, fed through the REAL
 *     wireServiceEvents event subscription (proc.output /
 *     proc.exit events, exactly as the host emits them):
 *     xray (a problem marker + 600 access lines to force
 *     general-ring eviction), mozilla, lanternd, tun-xray
 *     (marker + a proc.exit line);
 *   - the REAL buildProblemReport extracted from app.js.
 * It asserts EVERY marker is present, in its OWN section, with
 * problem markers in the Problems blocks; that the access-class
 * cap holds in the xray Recent block (≤10 access records); that
 * the header/settings secret exclusions survive; and that a
 * failed tail read degrades to a named line, never a failed
 * report. Plain node; the exit code is the gate. */
const fs = require('fs');
const os = require('os');
const path = require('path');

const electronDir = path.join(__dirname, '..');
const hostDir = path.join(electronDir, 'host');
const rendererDir = path.join(electronDir, 'renderer');
const ctlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8').replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};

const { readServiceLogTail, TAIL_PROBLEM_CAP } = require(path.join(hostDir, 'host-log'));

function extractFn(src, marker) {
  const a = src.indexOf(marker);
  if (a < 0) throw new Error('extract: marker not found: ' + marker);
  let depth = 0, end = -1;
  for (let i = src.indexOf('{', a); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  if (end < 0) throw new Error('extract: no end for ' + marker);
  return src.slice(a, end);
}

const ACCESS_RE = /\baccepted\b.+\[[^\]]*->/;
const accessLine = (i) => '2026/12/04 15:18:06.474121 from tcp:127.0.0.1:' + (20000 + i) +
  ' accepted tcp:92.4.90.129:40040 [socks-in -> proxy] #' + i;

/* ================= seed the temp service.log ================= */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2056-report-'));
const serviceLogPath = path.join(tmp, 'service.log');
const SHELL_PROBLEM = 'REPORT2056-SHELL-PROBLEM';
const SHELL_GENERAL = 'REPORT2056-SHELL-GENERAL';
const SHELL_OLD_PROBLEM = 'REPORT2056-SHELL-OLD-PROBLEM';
{
  const lines = [];
  lines.push('2026-12-04T23:00:00.000Z ember-host: logging to ' + serviceLogPath);
  for (let i = 0; i < 100; i++) lines.push('2026-12-04T23:00:01.000Z ember-host: routine filler ' + i);
  // The decisive line, buried: 600 access records + tail filler follow it.
  lines.push('2026-12-04T23:01:00.000Z ember-service: shell: ' + SHELL_PROBLEM +
    ' guardian request failed with 409 no usable pass');
  for (let i = 0; i < 600; i++) lines.push('2026-12-04T23:02:00.000Z [xray] ' + accessLine(i));
  for (let i = 0; i < 50; i++) lines.push('2026-12-04T23:03:00.000Z ember-host: tail filler ' + i);
  lines.push('2026-12-04T23:59:00.000Z ember-host: ' + SHELL_GENERAL + ' routine checkpoint reached');
  fs.writeFileSync(serviceLogPath, lines.join('\n') + '\n');
  fs.writeFileSync(serviceLogPath + '.old',
    '2026-12-03T22:00:00.000Z ember-host: previous generation opens\n' +
    '2026-12-03T22:05:00.000Z ember-host: ' + SHELL_OLD_PROBLEM + ' panic in the previous generation\n');
}

/* ================= A. the host tail reader (C2/C3) ================= */
function sectionHostTail() {
  console.log('A. host-log readServiceLogTail: split, caps, generations');
  const tail = readServiceLogTail(serviceLogPath);
  ok(!tail.error, 'A: the seeded log reads without error', tail.error);
  ok(tail.problems.some((l) => l.includes(SHELL_PROBLEM)),
    'A: the problem marker buried 600+ lines deep inside access spam is in problems');
  ok(tail.problems.some((l) => l.includes(SHELL_OLD_PROBLEM)),
    'A: the .old generation\'s problem marker is in problems');
  ok(tail.recent.some((l) => l.includes(SHELL_GENERAL)),
    'A: the general tail marker is in recent');
  const recentAccess = tail.recent.filter((l) => ACCESS_RE.test(l)).length;
  ok(recentAccess <= 10, 'A: access-class lines in recent are capped at 10', 'got ' + recentAccess);
  ok(tail.problems.length >= 2 && tail.recent.length > 0, 'A: both classes are non-empty');

  // Problem cap: 350 problem lines in the window -> newest 300 kept.
  const capPath = path.join(tmp, 'cap.log');
  const capLines = [];
  for (let i = 0; i < 350; i++) capLines.push('host line ' + i + ' error REPORT2056-CAP-' + i);
  fs.writeFileSync(capPath, capLines.join('\n') + '\n');
  const capTail = readServiceLogTail(capPath);
  ok(capTail.problems.length === TAIL_PROBLEM_CAP,
    'A: problems are capped at ' + TAIL_PROBLEM_CAP, 'got ' + capTail.problems.length);
  ok(capTail.problems[capTail.problems.length - 1].includes('REPORT2056-CAP-349'),
    'A: the cap keeps the NEWEST problem lines');

  // Scan window: a problem line older than the last 4000 lines is out.
  const winPath = path.join(tmp, 'window.log');
  const winLines = ['REPORT2056-OUTSIDE-WINDOW error marker at the very top'];
  for (let i = 0; i < 4500; i++) winLines.push('host filler line ' + i);
  fs.writeFileSync(winPath, winLines.join('\n') + '\n');
  const winTail = readServiceLogTail(winPath);
  ok(!winTail.problems.some((l) => l.includes('REPORT2056-OUTSIDE-WINDOW')),
    'A: a problem line outside the 4000-line scan window is not returned');
  ok(winTail.recent.length > 0 && winTail.recent.length <= 200,
    'A: recent stays within its 200-line cap', 'got ' + winTail.recent.length);

  // Missing file: a named error shape, never a throw.
  const missing = readServiceLogTail(path.join(tmp, 'nope', 'service.log'));
  ok(!!missing.error && missing.problems.length === 0 && missing.recent.length === 0,
    'A: a missing service.log returns { error } with empty classes', JSON.stringify(missing));
}

/* ================= B. the real builder path (C1/C3/C5) ================= */
let tailMode = 'real';   // 'real' | 'throw' | 'missing'
/* BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * builder's svc calls travel the REAL HTTP API server (shared
 * http-stub-host.cjs); proc events travel the REAL push path
 * via a controllable WebSocket fake. */
const { startStubHost } = require('./http-stub-host.cjs');
let svc = null; // the controllers' svc, assigned once the host is up
let wsInstance = null;
async function startHost() {
  await startStubHost({
    hostCall: svcStub,
    meta: async () => ({ userData: 'C:\\ud' }),
    storeGet: async (k) => (storeStub.has(k) ? storeStub.get(k) : null),
    storeSet: async (k, v) => { storeStub.set(k, v); },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    fetchText: async () => ({ ok: true, text: 'x' }),
  });
  class CtlWS {
    constructor(url) { this.url = url; this.readyState = 1; this.onopen = null; this.onmessage = null; this.onclose = null; this.onerror = null; wsInstance = this; }
    send() {} close() {} addEventListener() {} removeEventListener() {}
  }
  CtlWS.CONNECTING = 0; CtlWS.OPEN = 1; CtlWS.CLOSING = 2; CtlWS.CLOSED = 3;
  global.WebSocket = CtlWS;
}
const firePush = (event, data) => { wsInstance.onmessage({ data: JSON.stringify({ v: 1, event, data }) }); };
async function svcStub(method) {
  if (method === 'shell.log') return { logged: true };
  if (method === 'shell.logTail') {
    if (tailMode === 'throw') throw new Error('tail transport exploded (stub)');
    if (tailMode === 'missing') return readServiceLogTail(path.join(tmp, 'nope', 'service.log'));
    return readServiceLogTail(serviceLogPath);
  }
  return { ok: true };
}
const storeStub = new Map();
global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: {},
};
eval(ctlSrc);
const EC = global.window.EmberControllers;

const XRAY_PROBLEM = 'REPORT2056-XRAY-PROBLEM';
const XRAY_GENERAL = 'REPORT2056-XRAY-GENERAL';
const MOZ_PROBLEM = 'REPORT2056-MOZILLA-PROBLEM';
const LANT_PROBLEM = 'REPORT2056-LANTERN-PROBLEM';
const TUN_PROBLEM = 'REPORT2056-TUNXRAY-PROBLEM';
const SECRET_VALUE = 'REPORT2056-SECRET-VALUE';

/* The eval scope for the REAL app.js builder: only the globals
 * buildProblemReport itself reads, bound to the real
 * controllers state (LOGS/engineState are the shipped objects). */
const meta = { version: '2.2.0-test', platform: 'win32' };
const ENGINES = ['v2ray', 'mozilla', 'lantern'];
const engineState = EC.engineState;
const LOGS = EC.logs;
const store = { settings: { dailyProblemReport: false, apiToken: SECRET_VALUE, plainMarkerSetting: 'visible' } };
const selectedProfile = () => ({ name: 'REPORT2056 Profile', protocol: 'vless' });

let F = null;
try {
  const reStart = appSrc.indexOf('const REPORT_SECRET_KEY_RE');
  const reConst = appSrc.slice(reStart, appSrc.indexOf(';', reStart) + 1);
  const src = [
    reConst,
    extractFn(appSrc, 'function scrubReportLogLine'), // BUILD 2063 (M-5): report lines scrubbed
    extractFn(appSrc, 'function reportLogLineText'),
    extractFn(appSrc, 'function pushReportLogSection'),
    extractFn(appSrc, 'async function buildProblemReport'),
  ].join('\n');
  eval(src + '\n;F = { buildProblemReport };');
} catch (e) { ok(false, 'harness: app.js report builder extracts + evals', String((e && e.message) || e)); }

function sectionOf(report, title) {
  const marker = '--- ' + title + ' ---';
  const a = report.indexOf(marker);
  if (a < 0) return null;
  const rest = report.slice(a + marker.length);
  const b = rest.indexOf('\n--- ');
  return b < 0 ? rest : rest.slice(0, b);
}
const problemsBlock = (sec) => sec.slice(sec.indexOf('Problems:'), sec.indexOf('Recent lines:'));
const recentBlock = (sec) => sec.slice(sec.indexOf('Recent lines:'));

async function sectionReport() {
  console.log('B. buildProblemReport: per-source sections, every marker home');
  ok(!!F && typeof F.buildProblemReport === 'function', 'harness: the real buildProblemReport loaded');
  if (!F) return;
  EC.wireServiceEvents();
  ok(!!EC && !!EC.logs && !!wsInstance && typeof wsInstance.onmessage === 'function', 'harness: controllers + the event subscription loaded');
  const feed = (name, line) => firePush('proc.output', { name, line });

  // xray: problem marker first, then 600 access lines (the
  // general ring holds 500 — the marker is evicted from it and
  // must survive on problem retention alone), then a general
  // marker in the tail.
  feed('xray', XRAY_PROBLEM + ' error: core refused the seeded config');
  for (let i = 0; i < 600; i++) feed('xray', accessLine(i));
  feed('xray', XRAY_GENERAL + ' latest xray heartbeat ok');
  feed('mozilla', MOZ_PROBLEM + ' timeout waiting for the core api');
  feed('mozilla', 'mozilla general line, all quiet');
  feed('lanternd', LANT_PROBLEM + ' daemon connection denied by peer');
  feed('tun-xray', TUN_PROBLEM + ' bridge failed to start');
  firePush('proc.exit', { name: 'tun-xray', code: -1 });

  const report = await F.buildProblemReport();

  // Header + settings exclusions survive (C1).
  ok(report.startsWith('Ralysnd Ember — problem report'), 'B: the report header is intact');
  ok(report.includes('Selected profile: REPORT2056 Profile (vless)'),
    'B: the selected profile name+protocol line is intact');
  ok(report.includes('apiToken: [excluded]'), 'B: the secret-shaped settings key renders [excluded]');
  ok(!report.includes(SECRET_VALUE), 'B: the seeded secret value appears NOWHERE in the report');
  ok(report.includes('plainMarkerSetting: "visible"'), 'B: a plain settings key renders its value');
  ok(!report.includes('Logs (last 200 lines)'), 'B: the merged-then-sliced 2055 log pool is gone');

  // The shell/service section is FIRST among the log sections (C2).
  const shellSec = sectionOf(report, 'Shell / service log');
  ok(!!shellSec, 'B: the Shell / service log section exists');
  ok(report.indexOf('--- Shell / service log ---') < report.indexOf('--- xray ---'),
    'B: the shell section precedes the engine sections');
  ok(!!shellSec && problemsBlock(shellSec).includes(SHELL_PROBLEM),
    'B: the buried shell problem marker is in the shell Problems block');
  ok(!!shellSec && problemsBlock(shellSec).includes(SHELL_OLD_PROBLEM),
    'B: the .old generation marker is in the shell Problems block');
  ok(!!shellSec && recentBlock(shellSec).includes(SHELL_GENERAL),
    'B: the shell general marker is in the shell Recent block');

  // Every engine source: its own section, marker in Problems (C1/C3).
  const xraySec = sectionOf(report, 'xray');
  ok(!!xraySec, 'B: the xray section exists');
  ok(!!xraySec && problemsBlock(xraySec).includes(XRAY_PROBLEM),
    'B: the xray problem marker survived 600 access lines (problem retention) and sits in Problems');
  ok(!!xraySec && recentBlock(xraySec).includes(XRAY_GENERAL),
    'B: the xray general marker is in the xray Recent block');
  const xrayAccess = recentBlock(xraySec || '').split('\n').filter((l) => ACCESS_RE.test(l)).length;
  ok(xrayAccess <= 10, 'B: the xray Recent block carries at most 10 access records', 'got ' + xrayAccess);
  ok(!!xraySec && !problemsBlock(xraySec).includes(XRAY_GENERAL),
    'B: the xray general marker is NOT misfiled into Problems');

  const mozSec = sectionOf(report, 'mozilla');
  ok(!!mozSec && problemsBlock(mozSec).includes(MOZ_PROBLEM),
    'B: the mozilla problem marker is in the mozilla Problems block');
  ok(!!mozSec && recentBlock(mozSec).includes('mozilla general line, all quiet'),
    'B: the mozilla general line is in the mozilla Recent block');
  const lantSec = sectionOf(report, 'lanternd');
  ok(!!lantSec && problemsBlock(lantSec).includes(LANT_PROBLEM),
    'B: the lanternd problem marker is in the lanternd Problems block');
  const tunSec = sectionOf(report, 'tun-xray');
  ok(!!tunSec && problemsBlock(tunSec).includes(TUN_PROBLEM),
    'B: the tun-xray problem marker is in the tun-xray Problems block');
  ok(!!tunSec && problemsBlock(tunSec).includes('[exit code -1]'),
    'B: the tun-xray proc.exit line is retained in its Problems block');

  // No cross-contamination: a marker lives only in its own section.
  ok(!!mozSec && !mozSec.includes(XRAY_PROBLEM) && !!xraySec && !xraySec.includes(MOZ_PROBLEM),
    'B: sections do not leak into each other');

  // C2 degradation: a throwing tail verb and a host { error }
  // both degrade to a named line — the report still builds.
  tailMode = 'throw';
  const degraded = await F.buildProblemReport();
  ok(degraded.includes('(the service log could not be read: tail transport exploded (stub))'),
    'B: a throwing shell.logTail degrades to the named line');
  ok(degraded.includes(XRAY_PROBLEM), 'B: the degraded report still carries the engine sections');
  tailMode = 'missing';
  const degraded2 = await F.buildProblemReport();
  ok(degraded2.includes('(the service log could not be read: the service log file was not found'),
    'B: a host { error } tail degrades to the named line with its reason');
  tailMode = 'real';
}

/* ================= C. routing pins (C2/C5) ================= */
function sectionPins() {
  console.log('C. source pins: the verb routing and the one builder');
  /* BUILD 2059: the second dispatch site (svc:call) is gone —
   * the HTTP route GET /api/shell/log-tail dispatches to the
   * SAME hostCall('shell.logTail') in main. */
  const routes = mainSrc.split("method === 'shell.logTail'").length - 1;
  const httpApiSrc = fs.readFileSync(path.join(hostDir, 'http-api.js'), 'utf8');
  ok(routes === 1 && /pattern: \['api', 'shell', 'log-tail'\]/.test(httpApiSrc) &&
     httpApiSrc.includes("needFn('hostCall')('shell.logTail'"),
    'C: main.js routes shell.logTail in hostCall AND the HTTP route dispatches to it (one reader, one dispatch)', 'got ' + routes);
  ok(mainSrc.includes('readServiceLogTail(hostLog.filePath)'),
    'C: both routes call the real host reader over the live service.log path');
  const awaits = appSrc.split('await buildProblemReport()').length - 1;
  /* BUILD 2062 FIX (appearance-C, M-1): a THIRD caller joined by
   * design — exportDiagnostics() saves the SAME secret-free report
   * through the SAME save path (ember-diagnostics.txt). Still one
   * builder, no second export path; the count is pinned at 3. */
  ok(awaits === 3 && /async function exportDiagnostics\(\)/.test(appSrc),
    'C: saveProblemReport + exportDiagnostics + the daily path await the SAME builder (no second export path)', 'got ' + awaits);
  ok(!appSrc.includes('LOGS.lines(null)'), 'C: app.js no longer merges all log sources anywhere');
}

(async () => {
  try {
    sectionHostTail();
    await startHost();
    svc = EC.svc;
    await sectionReport();
    sectionPins();
  } catch (e) {
    fails++;
    console.log('FAIL suite crashed :: ' + ((e && e.stack) || e));
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
  console.log('repair2056-report: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})();
