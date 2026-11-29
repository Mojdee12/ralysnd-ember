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
// BUILD 2045 (scan F-1): the parser is concatenation-aware.
// In the real defaults, bridgeCredentials and
// panelCertificatePem are declared as ADJACENT STRING-LITERAL
// CONCATENATIONS ('…'\n'…'\n'…';) — Dart joins adjacent
// literals into one value. The old regex matched exactly one
// literal before the ';', so both fields extracted as null and
// were dropped SILENTLY: the shipped 2044 package carried a
// 3-field defaults file and RegionHop was dead with a false
// "placeholders" reason.
//
// ADVERSARIAL FIX ROUND (2045): the first 2045 parser still
// certified WRONG values — it returned the escape letter for
// \uXXXX / \xNN escapes (corrupting the value), matched
// declarations inside // comments (a commented-out decoy won
// over the real declaration), and copied ${…} interpolation
// through verbatim. This version is value-faithful or it
// fails, never both:
//   1. Comments are stripped by a lexer that tracks string
//      state, so comment text can neither hide nor impersonate
//      a declaration, and '//' inside a literal (https://…)
//      is preserved.
//   2. Escapes are decoded with Dart's exact rules (\n \r \t
//      \b \f \v \0 \\ \' \" \$ \xHH \uHHHH \u{H…}); an unknown
//      escape is a hard error.
//   3. Unescaped $ interpolation in a non-raw literal is a
//      hard error — it cannot be evaluated at build time, so
//      the build fails instead of shipping a corrupt value.
// A field that cannot be extracted FAITHFULLY is a hard
// error, never a silent drop — and the build additionally
// gates the produced JSON through
// check-regionhop-defaults.mjs (the shape contract the
// controller consumes; the two files and
// regionhop-defaults-test.cjs must move together).

import { readFileSync, writeFileSync } from 'node:fs';

const FIELDS = [
  'panelUrl',
  'legacyPanelUrl',
  'panelCertificatePem',
  'panelPassword',
  'bridgeCredentials',
];

// Strip // and /* */ comments while preserving string
// literals byte-for-byte. A small lexer: outside a string,
// comment openers are honoured; inside one, they are data.
function stripComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i);
      if (nl < 0) break;
      out += '\n';
      i = nl + 1;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      // Dart block comments NEST (re-review N-2): a depth
      // counter, not a search for the first */ — otherwise a
      // decoy declaration inside a nested comment survives
      // stripping as live code and wins the first match.
      let depth = 1;
      let k = i + 2;
      while (k < src.length && depth > 0) {
        if (src.startsWith('/*', k)) { depth++; k += 2; }
        else if (src.startsWith('*/', k)) { depth--; k += 2; }
        else k++;
      }
      if (depth > 0) throw new Error('unterminated block comment');
      out += ' ';
      i = k;
      continue;
    }
    // String literal start (optionally raw)?
    let raw = false;
    let j = i;
    if ((c === 'r' || c === 'R') && (src[i + 1] === "'" || src[i + 1] === '"')) {
      raw = true;
      j = i + 1;
    }
    const q = src[j];
    if (q === "'" || q === '"') {
      const triple = src.startsWith(q.repeat(3), j);
      const openLen = (raw ? 1 : 0) + (triple ? 3 : 1);
      let k = j + (triple ? 3 : 1);
      let closed = false;
      while (k < src.length) {
        if (!raw && src[k] === '\\') { k += 2; continue; }
        if (triple) {
          if (src.startsWith(q.repeat(3), k)) { k += 3; closed = true; break; }
          k++;
        } else {
          if (src[k] === q) { k++; closed = true; break; }
          if (src[k] === '\n') break;
          k++;
        }
      }
      if (!closed) throw new Error('unterminated string literal in source');
      out += src.slice(i, k);
      i = k;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

// Decode one non-raw literal body with Dart's escape rules.
// Throws on an unknown escape and on unescaped interpolation
// ($name / ${…}) — both mean the value cannot be known at
// build time, so the build must fail rather than ship a
// value that merely LOOKS complete.
function decodeDart(body, field) {
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '$') {
      throw new Error(`field ${field}: string interpolation cannot be evaluated at build time`);
    }
    if (c !== '\\') { out += c; continue; }
    const e = body[++i];
    switch (e) {
      case 'n': out += '\n'; break;
      case 'r': out += '\r'; break;
      case 't': out += '\t'; break;
      case 'b': out += '\b'; break;
      case 'f': out += '\f'; break;
      case 'v': out += '\v'; break;
      case '0': out += '\0'; break;
      case '\\': out += '\\'; break;
      case "'": out += "'"; break;
      case '"': out += '"'; break;
      case '$': out += '$'; break;
      case 'x': {
        const hex = body.slice(i + 1, i + 3);
        if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new Error(`field ${field}: malformed \\x escape`);
        out += String.fromCharCode(parseInt(hex, 16));
        i += 2;
        break;
      }
      case 'u': {
        if (body[i + 1] === '{') {
          const close = body.indexOf('}', i + 2);
          const hex = close > 0 ? body.slice(i + 2, close) : '';
          if (!/^[0-9a-fA-F]{1,6}$/.test(hex)) throw new Error(`field ${field}: malformed \\u{…} escape`);
          out += String.fromCodePoint(parseInt(hex, 16));
          i = close;
        } else {
          const hex = body.slice(i + 1, i + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Error(`field ${field}: malformed \\u escape`);
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
        }
        break;
      }
      default:
        throw new Error(`field ${field}: unknown escape \\${e ?? ''}`);
    }
  }
  return out;
}

// Parse the value of `static const String <name> = <literals>;`
// where <literals> is one or more adjacent string literals
// (comments already stripped). Returns the joined value, or
// null when the declaration or its literal sequence cannot be
// parsed. Throws (via decodeDart) when a literal's VALUE
// cannot be reproduced faithfully.
function extract(src, name) {
  const head = new RegExp(`static\\s+const\\s+String\\s+${name}\\s*=`);
  const m = head.exec(src);
  if (!m) return null;
  let i = m.index + m[0].length;
  let out = '';
  let parts = 0;
  for (;;) {
    while (i < src.length && /\s/.test(src[i])) i++;
    if (src[i] === ';') break;
    let raw = false;
    if ((src[i] === 'r' || src[i] === 'R') && (src[i + 1] === "'" || src[i + 1] === '"')) {
      raw = true;
      i++;
    }
    const q = src[i];
    if (q !== "'" && q !== '"') return null;
    if (src.startsWith(q.repeat(3), i)) {
      // Triple-quoted: find the closing triple not escaped
      // by a backslash (raw strings have no escapes).
      let end = -1;
      for (let k = i + 3; k < src.length; k++) {
        if (!raw && src[k] === '\\') { k++; continue; }
        if (src.startsWith(q.repeat(3), k)) { end = k; break; }
      }
      if (end < 0) return null;
      const body = src.slice(i + 3, end);
      out += raw ? body : decodeDart(body, name);
      i = end + 3;
    } else {
      // Single-line literal: scan to the closing quote,
      // keeping escape sequences intact for decodeDart.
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
      out += raw ? body : decodeDart(body, name);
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
let src;
try {
  src = stripComments(readFileSync(dartPath, 'utf8'));
} catch (e) {
  console.error(`regionhop defaults extraction FAILED: ${e.message}`);
  process.exit(1);
}
const out = {};
const missing = [];
try {
  for (const f of FIELDS) {
    const v = extract(src, f);
    if (v !== null && v !== '') out[f] = v;
    else missing.push(f);
  }
} catch (e) {
  // Unfaithful value (interpolation, unknown escape): fail
  // the build, naming the field only — never print values.
  console.error(`regionhop defaults extraction FAILED: ${e.message}`);
  process.exit(1);
}
if (missing.length) {
  // Never a silent drop (2045, scan F-1): a defaults file that
  // cannot yield every field the controller's contract needs
  // fails the build here, by field NAME only.
  console.error(`regionhop defaults extraction INCOMPLETE: missing/empty fields: ${missing.join(', ')}`);
  process.exit(1);
}
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(`regionhop defaults extracted (${Object.keys(out).length} fields)`);
