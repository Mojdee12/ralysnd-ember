'use strict';
/* regionhop-defaults test (BUILD 2045 regression lock, scan F-1).
 * Node, no framework. Locks the whole RegionHop defaults chain
 * that silently killed the feature in the shipped 2044 package:
 *
 *  1. The extractor joins ADJACENT STRING-LITERAL
 *     CONCATENATIONS (the real defaults' shape for
 *     bridgeCredentials + panelCertificatePem) into the full
 *     value — the old single-literal regex dropped both.
 *  2. The extractor hard-fails (exit 1, no output file) when a
 *     field cannot be extracted — never a silent drop.
 *  3. The completeness gate (check-regionhop-defaults.mjs)
 *     passes a contract-complete file and FAILS the exact
 *     3-field shape 2044 shipped, and fails placeholder values.
 *  4. RegionHopController.status() (the real class, loaded
 *     under a window stub) reports an INCOMPLETE file as
 *     incomplete — naming the missing fields — and reserves
 *     the "placeholders" reason for actual placeholders.
 *
 * All fixture values are synthetic. Run:
 *   node electron/tools/regionhop-defaults-test.cjs
 * Exit code is the gate: 0 = all green. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const toolsDir = __dirname;
const rendererDir = path.join(__dirname, '..', 'renderer');

let fails = 0, count = 0;
const ok = (cond, name) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name);
  if (!cond) fails++;
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rh2045-'));
const run = (script, args) => {
  try {
    execFileSync(process.execPath, [path.join(toolsDir, script), ...args],
      { stdio: ['ignore', 'pipe', 'pipe'] });
    return 0;
  } catch (e) { return e.status == null ? 1 : e.status; }
};

// A Dart fixture in the REAL defaults' shape: single literals
// for the URLs/password, adjacent-literal concatenations for
// the PEM and the credentials block.
const dartFixture = `library;

class RegionHopDefaults {
  const RegionHopDefaults._();

  static const String panelUrl =
      'https://panel.example.org:25000/secretprefix/';

  static const String legacyPanelUrl =
      'http://panel.example.org:25000/secretprefix/';

  static const String panelCertificatePem =
      '-----BEGIN CERTIFICATE-----\\n' 'LINEONE\\n' 'LINETWO\\n' '-----END CERTIFICATE-----\\n';

  static const String panelPassword =
      'synthetic-password';

  static const String bridgeCredentials =
      'de 26000 rh-de pass-de\\n'
      'nl 26001 rh-nl pass-nl\\n'
      'us 26002 rh-us pass-us';
}
`;
const dartPath = path.join(tmp, 'defaults.dart');
fs.writeFileSync(dartPath, dartFixture);
const jsonPath = path.join(tmp, 'out.json');

ok(run('extract-regionhop-defaults.mjs', [dartPath, jsonPath]) === 0,
  'extractor exits 0 on the concatenated-literal fixture');
const d = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
ok(d.panelUrl === 'https://panel.example.org:25000/secretprefix/', 'panelUrl extracted');
ok(d.panelCertificatePem ===
  '-----BEGIN CERTIFICATE-----\nLINEONE\nLINETWO\n-----END CERTIFICATE-----\n',
  'panelCertificatePem joined from 4 adjacent literals, escapes decoded');
ok(d.bridgeCredentials ===
  'de 26000 rh-de pass-de\nnl 26001 rh-nl pass-nl\nus 26002 rh-us pass-us',
  'bridgeCredentials joined from 3 adjacent literals');
ok(Object.keys(d).length === 5, 'all 5 fields present in the extracted JSON');

// The extractor must hard-fail — and write nothing — when a
// field is unparseable (a declaration whose value is not a
// string-literal sequence).
const badDart = dartFixture.replace("'synthetic-password';", "someOtherConstant;");
const badPath = path.join(tmp, 'bad.dart');
fs.writeFileSync(badPath, badDart);
const badOut = path.join(tmp, 'bad.json');
ok(run('extract-regionhop-defaults.mjs', [badPath, badOut]) === 1 && !fs.existsSync(badOut),
  'extractor hard-fails and writes nothing on an unparseable field');

// The gate: complete passes; the shipped-2044 3-field shape
// fails; placeholders fail.
ok(run('check-regionhop-defaults.mjs', [jsonPath]) === 0,
  'gate passes the contract-complete JSON');
const threeField = path.join(tmp, 'three.json');
fs.writeFileSync(threeField, JSON.stringify({
  panelUrl: d.panelUrl, legacyPanelUrl: d.legacyPanelUrl, panelPassword: d.panelPassword,
}));
ok(run('check-regionhop-defaults.mjs', [threeField]) === 1,
  'gate FAILS the 3-field shape build 2044 shipped');
const placeholderJson = path.join(tmp, 'placeholder.json');
fs.writeFileSync(placeholderJson, JSON.stringify({
  panelUrl: 'https://example.invalid:25000/placeholder/',
  legacyPanelUrl: 'http://example.invalid:25000/placeholder/',
  panelCertificatePem: '-----BEGIN CERTIFICATE-----\nPLACEHOLDER\n-----END CERTIFICATE-----\n',
  panelPassword: 'placeholder',
  bridgeCredentials: 'placeholder',
}));
ok(run('check-regionhop-defaults.mjs', [placeholderJson]) === 1,
  'gate FAILS placeholder values');

// The real controller: incomplete is reported as INCOMPLETE
// (naming fields), placeholders as placeholders, complete as
// available with 3 locations.
(async () => {
  let current = null;
  global.window = {
    __appRoot: 'C:\\fixture',
    __emberSettings: { regionHopEnabled: true },
    ember: { regionhopDefaults: async () => current },
  };
  eval(fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8'));
  const rh = window.EmberControllers.regionhop;
  ok(!!rh, 'controllers load; RegionHopController exposed');

  current = { panelUrl: d.panelUrl, legacyPanelUrl: d.legacyPanelUrl, panelPassword: d.panelPassword };
  let st = await rh.status();
  ok(!st.available && /INCOMPLETE/.test(st.reason) &&
     /bridgeCredentials/.test(st.reason) && /panelCertificatePem/.test(st.reason) &&
     !/placeholders/.test(st.reason),
    'status(): 3-field file -> INCOMPLETE reason naming the missing fields (not "placeholders")');

  current = JSON.parse(fs.readFileSync(placeholderJson, 'utf8'));
  st = await rh.status();
  ok(!st.available && /placeholders/.test(st.reason),
    'status(): placeholder file -> the placeholders reason');

  current = d;
  st = await rh.status();
  ok(st.available && st.locations.length === 3 &&
     st.locations.map(l => l.name).join(',') === 'de,nl,us',
    'status(): complete file -> available with de/nl/us locations');

  console.log(`\nregionhop-defaults test: ${count} checks, ${fails} failures`);
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
