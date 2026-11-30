// BUILD 2045 (analysis L-4) — regression lock for the
// updater's version comparison. Extracts parseSemver +
// isNewerVersion VERBATIM from electron/main.js (the same
// extraction discipline as the stub suites) and drives the
// case table: an update is offered only for a plain version
// tag strictly greater than the running version — never for
// an equal or lower tag, and never for a non-version tag
// (Android "v2158", Windows channel "v2045-windows").
//
// Run: node electron/tools/updater-stub-test.cjs
'use strict';
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name); }
}

const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
function extractFn(name) {
  const start = mainSrc.indexOf('function ' + name + '(');
  if (start < 0) throw new Error(name + ' not found in main.js');
  let depth = 0, i = mainSrc.indexOf('{', start);
  const bodyStart = i;
  for (; i < mainSrc.length; i++) {
    if (mainSrc[i] === '{') depth++;
    else if (mainSrc[i] === '}' && --depth === 0) return mainSrc.slice(start, i + 1);
  }
  throw new Error('unbalanced ' + name);
}
const sandbox = {};
new Function('exports', extractFn('parseSemver') + '\n' + extractFn('parseCurrentVersion') + '\n' + extractFn('isNewerVersion') +
  '\nexports.parseSemver = parseSemver; exports.isNewerVersion = isNewerVersion;')(sandbox);
const { parseSemver, isNewerVersion } = sandbox;

check('checkUpdates uses isNewerVersion (no string-inequality compare left)',
  mainSrc.includes('isNewerVersion(rel.tag_name, app.getVersion())') &&
  !mainSrc.includes('latest !== app.getVersion()'));

const cases = [
  // [tag, current, expected]
  ['v2.2.0', '2.2.0', false],        // equal → no update
  ['2.2.0', '2.2.0', false],
  ['v2.2.1', '2.2.0', true],         // patch newer
  ['v2.3.0', '2.2.0', true],         // minor newer
  ['v3.0.0', '2.2.0', true],         // major newer
  ['v2.1.9', '2.2.0', false],        // downgrade → NOT an update (the L-4 defect)
  ['v2.2.0', '2.2.1', false],        // running is newer
  ['v2158', '2.2.0', false],         // Android build tag → never
  ['v2045-windows', '2.2.0', false], // Windows channel tag → never
  ['2045-windows', '2.2.0', false],
  ['', '2.2.0', false],
  [null, '2.2.0', false],
  ['v2.2.0', 'not-a-version', false],
  ['v2.2.1', '2.2.0+2045', true],   // running version with a build suffix still compares (fix round)
  ['v2.2.0', '2.2.0+2045', false],  // …and equality still holds under a suffix
  ['v2.2.0-beta', '2.2.0', false],  // suffixed TAG stays a channel tag, never a version
];
for (const [tag, cur, want] of cases) {
  check(`isNewerVersion(${JSON.stringify(tag)}, ${JSON.stringify(cur)}) === ${want}`,
    isNewerVersion(tag, cur) === want);
}
check('parseSemver("v2.2.0") === [2,2,0]', JSON.stringify(parseSemver('v2.2.0')) === '[2,2,0]');
check('parseSemver("v2158") === null', parseSemver('v2158') === null);

console.log(`\nupdater stub test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
