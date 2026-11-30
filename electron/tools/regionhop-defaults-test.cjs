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

// Adversarial fix-round fixtures (2045): the extractor must
// be VALUE-faithful, not merely shape-complete.
// (a) \uXXXX, \xNN and \u{…} escapes decode to the real
// characters (the first 2045 parser returned the escape
// letter, corrupting the value while the gate still passed).
const escDart = dartFixture.replace("'synthetic-password';",
  "'pass-\\u0041\\x42\\u{43}-\\$x';");
const escPath = path.join(tmp, 'esc.dart');
fs.writeFileSync(escPath, escDart);
const escOut = path.join(tmp, 'esc.json');
ok(run('extract-regionhop-defaults.mjs', [escPath, escOut]) === 0,
  'extractor exits 0 on the escape fixture');
ok(JSON.parse(fs.readFileSync(escOut, 'utf8')).panelPassword === 'pass-ABC-$x',
  '\\u0041 \\x42 \\u{43} \\$ decode to the exact characters');
// (b) A commented-out decoy declaration must NOT win over the
// real one (comments are stripped before extraction).
const decoyDart = dartFixture.replace('class RegionHopDefaults {',
  "// static const String panelUrl = 'https://decoy.example.org/fake/';\n" +
  '/* static const String panelPassword = \'decoy\'; */\n' +
  'class RegionHopDefaults {');
const decoyPath = path.join(tmp, 'decoy.dart');
fs.writeFileSync(decoyPath, decoyDart);
const decoyOut = path.join(tmp, 'decoy.json');
ok(run('extract-regionhop-defaults.mjs', [decoyPath, decoyOut]) === 0,
  'extractor exits 0 on the decoy-comment fixture');
const dd = JSON.parse(fs.readFileSync(decoyOut, 'utf8'));
ok(dd.panelUrl === d.panelUrl && dd.panelPassword === d.panelPassword,
  'commented-out decoy declarations are ignored; the real values win');
// (c) Interpolation is unevaluable at build time: hard fail.
const interpDart = dartFixture.replace("'synthetic-password';", "'abc${secret}def';");
const interpPath = path.join(tmp, 'interp.dart');
fs.writeFileSync(interpPath, interpDart);
const interpOut = path.join(tmp, 'interp.json');
ok(run('extract-regionhop-defaults.mjs', [interpPath, interpOut]) === 1 && !fs.existsSync(interpOut),
  'extractor hard-fails on string interpolation (no corrupt value ships)');
// (d) An unknown escape is a hard fail, not a silent letter.
const unkDart = dartFixture.replace("'synthetic-password';", "'bad\\qescape';");
const unkPath = path.join(tmp, 'unk.dart');
fs.writeFileSync(unkPath, unkDart);
const unkOut = path.join(tmp, 'unk.json');
ok(run('extract-regionhop-defaults.mjs', [unkPath, unkOut]) === 1 && !fs.existsSync(unkOut),
  'extractor hard-fails on an unknown escape');
// (e) A block comment BETWEEN concatenated literals is legal
// Dart and must join cleanly.
const midCommentDart = dartFixture.replace(
  "'de 26000 rh-de pass-de\\n'\n      'nl 26001 rh-nl pass-nl\\n'",
  "'de 26000 rh-de pass-de\\n' /* relay list */ 'nl 26001 rh-nl pass-nl\\n'");
const midPath = path.join(tmp, 'mid.dart');
fs.writeFileSync(midPath, midCommentDart);
const midOut = path.join(tmp, 'mid.json');
ok(run('extract-regionhop-defaults.mjs', [midPath, midOut]) === 0 &&
   JSON.parse(fs.readFileSync(midOut, 'utf8')).bridgeCredentials === d.bridgeCredentials,
  'block comment between concatenated literals joins cleanly');

// (f) A decoy inside a NESTED block comment (re-review N-2):
// Dart block comments nest, so the decoy is still comment
// and the real declarations must win.
const nestedDart = dartFixture.replace('class RegionHopDefaults {',
  "/* outer /* inner */ static const String panelUrl = 'https://decoy.example.org/fake/'; */\n" +
  'class RegionHopDefaults {');
const nestedPath = path.join(tmp, 'nested.dart');
fs.writeFileSync(nestedPath, nestedDart);
const nestedOut = path.join(tmp, 'nested.json');
ok(run('extract-regionhop-defaults.mjs', [nestedPath, nestedOut]) === 0,
  'extractor exits 0 on the nested-comment fixture');
ok(JSON.parse(fs.readFileSync(nestedOut, 'utf8')).panelUrl === d.panelUrl,
  'decoy inside a nested block comment is ignored; the real value wins');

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
  eval(fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n'));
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
