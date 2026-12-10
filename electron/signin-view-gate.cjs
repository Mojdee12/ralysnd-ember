'use strict';
/* BUILD 2053 (Mozilla, M1): the sign-in view gate, as a pure
 * CJS module with NO Electron imports — main.js requires it for
 * the ember:mozillaSignInView handler and the success
 * intercept, and the CI contract leg
 * (BUILD 2060: tools/harness2052-mozilla-contract-leg.cjs was
 * deleted with the tailer; the gate is now pinned by
 * tools/mozilla2060-contract-test.cjs, which requires the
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
 * The success intercept: mozillaSignInSuccessResult(navUrl)
 * returns the parsed {code, state, error} for OUR success URL,
 * else null. MOZILLA_SIGNIN_SUCCESS_PREFIX is the full
 * contract address, client id included (another client's
 * success address is not our sign-in answer); it is kept for
 * display/logging and as the renderer's shared literal source.
 *
 * BUILD 2053 fix round (C3): the matcher is PARSE-based, never
 * a raw-string prefix test. The pre-fix startsWith accepted
 * 'https://accounts.firefox.com/oauth/success/<client-id>' +
 * '.evil.example/?code=…&state=…' — a URL whose parsed path is
 * not the success path at all — and M3 removed navigation
 * confinement, so any page the view reached could hand forged
 * {code, state} to the flow. Now the URL must parse, protocol
 * must be https:, hostname must be exactly
 * accounts.firefox.com, and pathname must be exactly
 * '/oauth/success/' + the client id — no suffix, no extra
 * path segments. Any deviation returns null. */
const MOZILLA_SIGNIN_SUCCESS_PREFIX = 'https://accounts.firefox.com/oauth/success/a2270f727f45f648';
const MOZILLA_SIGNIN_SUCCESS_HOSTNAME = 'accounts.firefox.com';
const MOZILLA_SIGNIN_SUCCESS_PATHNAME = '/oauth/success/a2270f727f45f648';

function isMozillaSignInUrl(url) {
  if (typeof url !== 'string' || !url) return false;
  let u = null;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && u.hostname === 'accounts.firefox.com';
}

function mozillaSignInSuccessResult(navUrl) {
  if (typeof navUrl !== 'string' || !navUrl) return null;
  let u = null;
  try { u = new URL(navUrl); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  if (u.hostname !== MOZILLA_SIGNIN_SUCCESS_HOSTNAME) return null;
  if (u.pathname !== MOZILLA_SIGNIN_SUCCESS_PATHNAME) return null;
  /* BUILD 2053 fix round 2 (NC-3): only the DEFAULT port is
   * the contract address — a parsed https URL with an
   * explicit :443 yields port '' (accepted); any other port
   * is a different origin and is rejected. And a URL that
   * carries NEITHER a code NOR an error (e.g. the parameters
   * stranded in the fragment, which searchParams never sees)
   * is not a success answer at all: a genuine success always
   * carries one of the two, so the empty result is null
   * instead of settling the view as a contentless "success". */
  if (u.port !== '') return null;
  const q = u.searchParams;
  const result = { code: q.get('code') || '', state: q.get('state') || '', error: q.get('error') || '' };
  if (!result.code && !result.error) return null;
  return result;
}

module.exports = { isMozillaSignInUrl, MOZILLA_SIGNIN_SUCCESS_PREFIX, mozillaSignInSuccessResult };
