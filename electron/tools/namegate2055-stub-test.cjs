'use strict';
/* Name gate (BUILD 2055, WS5): the owner's name-removal order —
 * the name "Rayan Vakili" must not appear anywhere in the app.
 * This gate scans every SHIPPED app surface for the three
 * forbidden patterns:
 *
 *   "Rayan Vakili"   (Latin full name)
 *   "رایان وکیلی"    (Persian full name)
 *   "Vakili"         (bare surname — catches partial credits)
 *
 * Surfaces scanned (the files that ship in the app):
 *   electron/renderer/**   (UI templates, app.js, controllers.js, CSS, assets text)
 *   electron/main.js
 *   electron/preload.js
 *   electron/host/**       (the Node host that ships with the shell)
 *   app/lib/**             (the Flutter app sources)
 *   core/**                (Go sources — literals ship inside the built exes; W9)
 *   scripts/**             (build/installer metadata; W9)
 *
 * Binary files (images, fonts, archives) are skipped by
 * extension — the patterns are text and cannot hide in them in
 * a user-visible way. Non-shipped docs/history in the tree are
 * deliberately OUT of scope here; they are listed by hand in
 * the build report, not gated.
 *
 * Mechanism: every file is read as UTF-8 text, each pattern is
 * counted with a plain substring scan, and every match is
 * reported as file:line. The gate fails (exit 1) when the
 * total match count is > 0 — so a single re-introduced credit
 * line anywhere on a shipped surface turns it red.
 *
 * Style follows the neighbouring repair*-stub-test.cjs suites
 * (plain node, check() helper, exit code is the gate).
 *
 * Run: node electron/tools/namegate2055-stub-test.cjs
 * Exit code is the gate: 0 = green. */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');

const PATTERNS = ['Rayan Vakili', 'رایان وکیلی', 'Vakili'];

const BINARY_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.icns',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.zip', '.gz', '.tgz', '.7z', '.exe', '.dll', '.node',
  '.apk', '.aab', '.so', '.dylib', '.bin', '.dat', '.mp4', '.mp3',
]);

let failures = 0, count = 0;
function check(name, cond, extra) {
  count++;
  if (cond) console.log('ok ' + count + ' - ' + name);
  else { failures++; console.log('NOT OK ' + count + ' - ' + name + (extra ? ' :: ' + extra : '')); }
}

function walk(dir, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch (e) { return out; }
  for (const ent of entries) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === '.git') continue;
      walk(p, out);
    } else if (ent.isFile()) {
      if (!BINARY_EXT.has(path.extname(ent.name).toLowerCase())) out.push(p);
    }
  }
  return out;
}

const surfaces = [];
/* BUILD 2055 (adversarial W9): the scan set also covers the
 * Go core sources (their string literals ship inside the
 * built exes) and the build scripts (installer metadata) —
 * a credit re-appearing there must turn the gate red too.
 * Latin patterns match case-insensitively. electron/tools
 * stays out of scope: suites are not shipped surfaces and
 * several legitimately quote historical strings. */
for (const rel of ['electron/renderer', 'electron/host', 'app/lib', 'core', 'scripts']) {
  walk(path.join(root, rel), surfaces);
}
for (const rel of ['electron/main.js', 'electron/preload.js']) {
  const p = path.join(root, rel);
  if (fs.existsSync(p)) surfaces.push(p);
}

check('scan surfaces are non-empty (renderer, host, app/lib, core, scripts, main, preload)', surfaces.length > 50,
  'only ' + surfaces.length + ' files found under ' + root);
check('the known About surfaces are inside the scan set',
  ['electron/renderer/templates.json', 'app/lib/ui/about_page.dart',
   'app/lib/ui/ember/ember_info.dart', 'app/lib/ui/ember/map_settings.dart']
    .every((rel) => surfaces.includes(path.join(root, rel))));

let totalMatches = 0;
const hits = [];
for (const file of surfaces) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) { continue; }
  const lines = text.split('\n');
  for (const pat of PATTERNS) {
    const latin = /^[ -~]+$/.test(pat);
    const needle = latin ? pat.toLowerCase() : pat;
    lines.forEach((line, i) => {
      const hay = latin ? line.toLowerCase() : line;
      let idx = hay.indexOf(needle);
      while (idx >= 0) {
        totalMatches++;
        hits.push(path.relative(root, file) + ':' + (i + 1) + ' — ' + JSON.stringify(pat));
        idx = hay.indexOf(needle, idx + needle.length);
      }
    });
  }
}

check('zero forbidden-name matches on shipped app surfaces', totalMatches === 0,
  hits.slice(0, 20).join(' | '));
console.log('scanned ' + surfaces.length + ' files, ' + totalMatches + ' forbidden matches');

console.log('---');
console.log(count + ' checks, ' + failures + ' failures');
process.exit(failures ? 1 : 0);
