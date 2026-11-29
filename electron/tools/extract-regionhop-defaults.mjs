// Build-time tool: converts the RegionHop defaults from their
// canonical Dart source (app/lib/regionhop/
// regionhop_defaults.dart — the real file reaches the build
// only through the CI secret, base64-encoded) into the JSON
// the Electron shell reads at runtime
// (resources/regionhop-defaults.json in the packaged app).
//
// Usage: node extract-regionhop-defaults.mjs <defaults.dart> <out.json>
//
// The tool extracts string constants by name; it contains no
// values of its own and prints none.
//
// BUILD 2045 (scan F-1): the parser is now concatenation-aware.
// In the real defaults, bridgeCredentials and
// panelCertificatePem are declared as ADJACENT STRING-LITERAL
// CONCATENATIONS ('…'\n'…'\n'…';) — Dart joins adjacent
// literals into one value. The old regex matched exactly one
// literal before the ';', so both fields extracted as null and
// were dropped SILENTLY: the shipped 2044 package carried a
// 3-field defaults file and RegionHop was dead with a false
// "placeholders" reason. The parser below walks the literal
// sequence token by token (single/double/triple-quoted, raw
// r-prefixed) and joins the parts exactly as Dart does. A
// field that still cannot be extracted is now a hard error,
// never a silent drop — and the build additionally gates the
// produced JSON through check-regionhop-defaults.mjs.

import { readFileSync, writeFileSync } from 'node:fs';

const FIELDS = [
  'panelUrl',
  'legacyPanelUrl',
  'panelCertificatePem',
  'panelPassword',
  'bridgeCredentials',
];

function unescapeDart(s) {
  return s.replace(/\\(.)/g, (_, c) => {
    switch (c) {
      case 'n': return '\n';
      case 'r': return '\r';
      case 't': return '\t';
      case '\\': return '\\';
      case "'": return "'";
      case '"': return '"';
      case '$': return '$';
      default: return c;
    }
  });
}

// Parse the value of `static const String <name> = <literals>;`
// where <literals> is one or more adjacent string literals
// separated only by whitespace. Returns the joined value, or
// null when the declaration or its literal sequence cannot be
// parsed.
function extract(src, name) {
  const head = new RegExp(`static\\s+const\\s+String\\s+${name}\\s*=`);
  const m = head.exec(src);
  if (!m) return null;
  let i = m.index + m[0].length;
  let out = '';
  let parts = 0;
  for (;;) {
    // Skip whitespace AND `//` line comments between the head
    // and the literals / between literals: the declaration
    // value may sit on the following line(s).
    while (i < src.length) {
      if (/\s/.test(src[i])) { i++; continue; }
      if (src.startsWith('//', i)) {
        const nl = src.indexOf('\n', i);
        i = nl < 0 ? src.length : nl + 1;
        continue;
      }
      break;
    }
    if (src[i] === ';') break;
    let raw = false;
    if ((src[i] === 'r' || src[i] === 'R') && (src[i + 1] === "'" || src[i + 1] === '"')) {
      raw = true;
      i++;
    }
    const q = src[i];
    if (q !== "'" && q !== '"') return null;
    if (src.startsWith(q.repeat(3), i)) {
      const end = src.indexOf(q.repeat(3), i + 3);
      if (end < 0) return null;
      const body = src.slice(i + 3, end);
      out += raw ? body : unescapeDart(body);
      i = end + 3;
    } else {
      // Single-line literal: scan to the closing quote,
      // keeping escape sequences intact for unescapeDart.
      let j = i + 1;
      let body = '';
      let closed = false;
      while (j < src.length) {
        const c = src[j];
        if (!raw && c === '\\') { body += src.slice(j, j + 2); j += 2; continue; }
        if (c === q) { closed = true; break; }
        if (c === '\n') return null; // unterminated single-line string
        body += c;
        j++;
      }
      if (!closed) return null;
      out += raw ? body : unescapeDart(body);
      i = j + 1;
    }
    parts++;
  }
  return parts > 0 ? out : null;
}

const [dartPath, outPath] = process.argv.slice(2);
if (!dartPath || !outPath) {
  console.error('usage: extract-regionhop-defaults.mjs <defaults.dart> <out.json>');
  process.exit(2);
}
const src = readFileSync(dartPath, 'utf8');
const out = {};
const missing = [];
for (const f of FIELDS) {
  const v = extract(src, f);
  if (v !== null && v !== '') out[f] = v;
  else missing.push(f);
}
if (missing.length) {
  // Never a silent drop (2045, scan F-1): a defaults file that
  // cannot yield every field the controller's contract needs
  // fails the build here, by field NAME only (no values are
  // ever printed).
  console.error(`regionhop defaults extraction INCOMPLETE: missing/empty fields: ${missing.join(', ')}`);
  process.exit(1);
}
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(`regionhop defaults extracted (${Object.keys(out).length} fields)`);
