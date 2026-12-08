/// Build 2175 (component 2): how to authenticate to the Cloudflare API
/// with a given credential — a port of the donor's CloudAuth.kt
/// (scanner/data/CloudAuth.kt), behaviour-identical, OkHttp-free.
///
/// Cloudflare accepts two credentials, with different headers:
///  - a Global API Key goes in `X-Auth-Key` alongside `X-Auth-Email`.
///    It is exactly 37 lowercase hex characters, and useless without
///    the account's email.
///  - an API token goes in `Authorization: Bearer`. It carries its own
///    identity, so no email is involved; sending one as `X-Auth-Key`
///    does not fail cleanly — Cloudflare authenticates the account and
///    then refuses every resource with error 10037.
///
/// Which scheme a credential works with is PROVEN by the probe in
/// [CloudAccounts.addAccount] (`/user/tokens/verify` answers 200 only
/// for a token; `/user` with the X-Auth pair answers 200 only for a
/// Global Key) and recorded as [CloudAccount.authScheme]. The shape
/// check below is only ever consulted for a credential whose scheme was
/// never proven — and it is known to be narrower than reality (a working
/// 52-character global key has been observed on a real account).
library;

/// The classic Global API Key shape: 37 lowercase hex characters.
bool isGlobalKey(String token, String email) =>
    email.trim().isNotEmpty &&
    RegExp(r'^[0-9a-f]{37}$').hasMatch(token.trim());

/// The headers for a raw credential (token + email), by shape.
Map<String, String> headersFor(String token, String email) {
  if (isGlobalKey(token, email)) {
    return {
      'X-Auth-Email': email.trim(),
      'X-Auth-Key': token.trim(),
      'Content-Type': 'application/json',
    };
  }
  return {
    'Authorization': 'Bearer ${token.trim()}',
    'Content-Type': 'application/json',
  };
}

/// True when the Bearer form applies to an account: what the add-time
/// probe proved wins; unproven accounts fall back to the shape check.
bool useBearer({required String? authScheme, required String token, required String email}) {
  switch (authScheme) {
    case 'bearer':
      return true;
    case 'global':
      return false;
    default:
      return !isGlobalKey(token, email);
  }
}

/// The headers for an account, preferring what was actually proven.
Map<String, String> headersForAccount({
  required String? authScheme,
  required String token,
  required String email,
}) {
  if (useBearer(authScheme: authScheme, token: token, email: email)) {
    return {
      'Authorization': 'Bearer ${token.trim()}',
      'Content-Type': 'application/json',
    };
  }
  return {
    'X-Auth-Email': email.trim(),
    'X-Auth-Key': token.trim(),
    'Content-Type': 'application/json',
  };
}
