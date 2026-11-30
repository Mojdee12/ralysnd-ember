'use strict';
/* BUILD 2050 tier-(b) leg (i) — the Job Object proof against
 * the REAL platform backend (foundation §D's artefact, as a
 * standalone leg the CI runner executes): a host process
 * spawns a long-lived sleeper child through the real
 * proc-manager + real job backend (kernel32 Job Object
 * KILL_ON_JOB_CLOSE on Windows; the pdeathsig analogue on a
 * Linux dev host); the host is then KILLED (SIGKILL /
 * taskkill /F equivalent — no graceful stop, no settle); the
 * child MUST die. Exit 0 = proof, 1 = finding.
 *
 * The sleeper is a copy of the running Node binary renamed to
 * xray.exe under a temp install root (so core-paths resolves
 * it on any platform), running a sleep script passed as arg. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const hostDir = path.join(__dirname, '..', 'host');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2050-jobleg-'));
  try {
    const root = path.join(tmp, 'install');
    const stubExe = path.join(root, 'xray', 'xray.exe');
    fs.mkdirSync(path.dirname(stubExe), { recursive: true });
    fs.copyFileSync(process.execPath, stubExe);
    try { fs.chmodSync(stubExe, 0o755); } catch {}
    const sleeper = path.join(tmp, 'sleeper.cjs');
    fs.writeFileSync(sleeper, 'setInterval(() => {}, 1000);\n');
    const hostScript = path.join(tmp, 'leg-host.cjs');
    fs.writeFileSync(hostScript, `'use strict';
const path = require('path');
const { createCorePaths } = require(${JSON.stringify(path.join(hostDir, 'core-paths'))});
const { createJobBackend } = require(${JSON.stringify(path.join(hostDir, 'job-object'))});
const { createReaper } = require(${JSON.stringify(path.join(hostDir, 'reap'))});
const { ProcManager } = require(${JSON.stringify(path.join(hostDir, 'proc-manager'))});
const log = { log: () => {} };
(async () => {
  const backend = createJobBackend({ log });
  console.log('BACKEND=' + backend.name);
  const pm = new ProcManager({ corePaths: createCorePaths(${JSON.stringify(root)}),
    log, job: backend, reaper: createReaper({ log }), emit: () => {} });
  const st = await pm.start({ name: 'xray', exe: 'xray', args: [${JSON.stringify(sleeper)}] });
  console.log('CHILD_PID=' + st.pid);
  setInterval(() => {}, 1000);
})().catch((e) => { console.error(e); process.exit(2); });
`);
    const host = spawn(process.execPath, [hostScript], { stdio: ['ignore', 'pipe', 'pipe'] });
    const childPid = await new Promise((resolve, reject) => {
      let buf = '';
      host.stdout.on('data', (d) => { buf += d; const m = /CHILD_PID=(\d+)/.exec(buf); if (m) resolve(Number(m[1])); });
      host.stderr.on('data', (d) => { buf += d; });
      host.on('exit', () => reject(new Error('leg host exited early: ' + buf)));
      setTimeout(() => reject(new Error('no CHILD_PID within 20 s: ' + buf)), 20000);
    });
    console.log('leg(i): host spawned sleeper child pid ' + childPid + ' through proc-manager + the real job backend');
    host.kill('SIGKILL');
    let alive = true;
    for (let i = 0; i < 50 && alive; i++) {
      await sleep(100);
      try { process.kill(childPid, 0); } catch { alive = false; }
    }
    if (alive) { console.log('leg(i): FAIL — child survived the host kill'); process.exit(1); }
    console.log('leg(i): PASS — child died when the host was killed');
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}
main().catch((e) => { console.error('leg(i): FAIL — ' + String((e && e.message) || e)); process.exit(1); });
