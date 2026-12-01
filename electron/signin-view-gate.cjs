'use strict';
/* BUILD 2053 (Mozilla, M1): the sign-in view gate, as a pure
 * CJS module with NO Electron imports — main.js requires it for
 * the ember:mozillaSignInView handler and the success
 * intercept, and the CI contract leg
 * (tools/harness2052-mozilla-contract-leg.cjs) requires the
 * SAME module to pin the gate against the real core's issued
 * auth_url, so the gate can never again be coded against a doc
 * instead of the binary (the 2052 defect: main.js gated on
 * /^https:\/\/accounts\.firefox\.com\/oauth\/authorize\?/ while
 * the core issues https://accounts.firefox.com/authorization?…
 * — core/internal/fxa/oauth.go browserAuthorizeURL — so no
 * window ever opened and every sign-in died in milliseconds).
 *
 * isMozillaSignInUrl(url): true iff url is a string that
 * parses, protocol https:, hostname exactly
 * accounts.firefox.com. NO path condition — the old (working)
 * host loaded the core's authUrl verbatim, and the core owns
 * the path it issues.
 *
 * The success intercept: MOZILLA_SIGNIN_SUCCESS_PREFIX is the
 * FULL contract prefix, client id included (another client's
 * success address is not our sign-in answer), and
 * mozillaSignInSuccessResult(navUrl) returns the parsed
 * {code, state, error} for a URL under that prefix, else null. */
const MOZILLA_SIGNIN_SUCCESS_PREFIX = 'https://accounts.firefox.com/oauth/success/a2270f727f45f648';

function isMozillaSignInUrl(url) {
  if (typeof url !== 'string' || !url) return false;
  let u = null;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && u.hostname === 'accounts.firefox.com';
}

function mozillaSignInSuccessResult(navUrl) {
  if (typeof navUrl !== 'string' || !navUrl.startsWith(MOZILLA_SIGNIN_SUCCESS_PREFIX)) return null;
  let out = { code: '', state: '', error: '' };
  try {
    const q = new URL(navUrl).searchParams;
    out = { code: q.get('code') || '', state: q.get('state') || '', error: q.get('error') || '' };
  } catch { /* unparseable success URL — empty result, the poll will say so */ }
  return out;
}

module.exports = { isMozillaSignInUrl, MOZILLA_SIGNIN_SUCCESS_PREFIX, mozillaSignInSuccessResult };
