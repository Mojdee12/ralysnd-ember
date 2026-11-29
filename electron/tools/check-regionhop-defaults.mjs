// Build-time gate (BUILD 2045, scan F-1): validates a
// regionhop-defaults.json against the RegionHopController's
// contract in the shell. The 2044 package shipped a 3-field
// file because the extractor silently dropped two fields and
// nothing checked completeness — this gate is the blocking
// check that makes that class of failure a build failure.
//
// Usage: node check-regionhop-defaults.mjs <defaults.json>
// Exit 0 = complete and usable; exit 1 = incomplete (reasons
// printed by field NAME and shape only — never values).
//
// The contract mirrors RegionHopController.status() /
// parseRelays() in electron/renderer/controllers.js:
//   - all five fields present and non-empty strings;
//   - panelUrl is not the placeholder host (example.invalid);
//   - panelPassword / bridgeCredentials are not the literal
//     'placeholder';
//   - panelCertificatePem carries a PEM block;
//   - bridgeCredentials yields at least one usable relay line
//     ("name port user password", port 1..65535).

import { readFileSync } from 'node:fs';

const FIELDS = [
  'panelUrl',
  'legacyPanelUrl',
  'panelCertificatePem',
  'panelPassword',
  'bridgeCredentials',
];

export function checkRegionHopDefaults(d) {
  const problems = [];
  if (!d || typeof d !== 'object') return ['defaults JSON is not an object'];
  for (const f of FIELDS) {
    if (typeof d[f] !== 'string' || d[f] === '') problems.push(`missing/empty field: ${f}`);
  }
  if (problems.length) return problems;
  if (/example\.invalid/i.test(d.panelUrl)) problems.push('panelUrl is the placeholder host');
  if (d.panelPassword === 'placeholder') problems.push('panelPassword is the placeholder value');
  if (d.bridgeCredentials === 'placeholder') problems.push('bridgeCredentials is the placeholder value');
  if (!d.panelCertificatePem.includes('-----BEGIN CERTIFICATE-----') ||
      !d.panelCertificatePem.includes('-----END CERTIFICATE-----')) {
    problems.push('panelCertificatePem carries no PEM block');
  }
  let relays = 0;
  for (const line of d.bridgeCredentials.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4) continue;
    const port = Number(parts[1]);
    if (parts[0] && Number.isInteger(port) && port >= 1 && port <= 65535) relays++;
  }
  if (!relays) problems.push('bridgeCredentials yields no usable relay line');
  return problems;
}

const isMain = process.argv[1] && process.argv[1].endsWith('check-regionhop-defaults.mjs');
if (isMain) {
  const [jsonPath] = process.argv.slice(2);
  if (!jsonPath) {
    console.error('usage: check-regionhop-defaults.mjs <defaults.json>');
    process.exit(2);
  }
  let d;
  try {
    d = JSON.parse(readFileSync(jsonPath, 'utf8'));
  } catch (e) {
    console.error(`regionhop defaults gate: cannot parse ${jsonPath}: ${e.message}`);
    process.exit(1);
  }
  const problems = checkRegionHopDefaults(d);
  if (problems.length) {
    console.error(`regionhop defaults gate FAILED: ${problems.join('; ')}`);
    process.exit(1);
  }
  console.log('regionhop defaults gate: complete (5 fields, contract-shaped)');
}
