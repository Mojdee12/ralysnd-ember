/// Build 2179: what a panel's failed subscription answer means, and
/// how much of it the race may show.
///
/// Root cause, firsthand: both panels the owner raced (Nahan, MLM)
/// answered their subscription fetch with HTTP 500, and the race
/// showed only `Subscription answered HTTP 500.` — the body that
/// names the fault was thrown away. For MLM the body IS the
/// diagnosis: the deployed worker answers every request with
/// `Database binding not found. Add a D1 binding in Settings →
/// Bindings.` (donor `worker-src/studio/03-entry.js:17-21`) when the
/// worker was uploaded with no D1 binding — a script upload REPLACES
/// the binding list (donor `MlmDeployer` / Ember `CfWorkers.upload`),
/// so any upload that omitted it leaves a worker that 500s on
/// everything, including the exact `GET /api/users` the race makes.
/// For Nahan the current bundle has no 500 path on the subscription
/// route at all (its top-level fetch catch answers 404, D1 failures
/// fall back to defaults — donor `assets/nahan_worker.js`), so a
/// 500 from that URL means the deployed script is stale, a different
/// build, or failing at startup. Either way the remedy is the same:
/// redeploy the current bundle with the fixed 2178 deployer, which
/// rebinds the panel's D1 database (reused, never deleted).
///
/// A 500 is therefore not "no config" in the ordinary sense: it is
/// a broken deployed worker, and the race must say so, show the
/// panel's own words, and offer the redeploy — instead of marking
/// the lane OUT with no path forward.
library;

/// A panel subscription fetch answered HTTP 500: the deployed
/// worker itself failed, not the network and not the account. The
/// donor workers only 500 when their own code fails (MLM: no D1
/// binding; Nahan: no 500 path in the current bundle, so a stale
/// or crashing deploy); a 401/403/404 is an auth or routing
/// problem, never a broken worker.
bool panelHttpIsBrokenWorker(int status) => status == 500;

/// The most a panel's error body may show, in the UI or a log:
/// at most [maxLength] characters, whitespace collapsed, HTML
/// stripped (a Cloudflare edge error page is markup, not words),
/// and anything shaped like a credential redacted. The bodies
/// these workers actually send are fixed sentences (`Database
/// binding not found…`); a body that carried a token must never
/// reach the screen because the fetch happened to fail.
String sanitizePanelErrorBody(String body, {int maxLength = 200}) {
  var text = body.replaceAll(RegExp(r'<[^>]*>'), ' ');
  text = text.replaceAll(RegExp(r'\s+'), ' ').trim();
  // Anything shaped like a credential, never shown in full:
  // a Config Studio key, a session cookie, a Bearer token, and
  // any long opaque run (hex / base64 / uuid-shaped).
  text = text.replaceAllMapped(
    RegExp(r'cs_[A-Za-z0-9_-]+'),
    (_) => 'cs_…',
  );
  text = text.replaceAllMapped(
    RegExp(r'panel_session=[^;\s]*'),
    (_) => 'panel_session=…',
  );
  text = text.replaceAllMapped(
    RegExp(r'Bearer\s+\S+'),
    (_) => 'Bearer …',
  );
  text = text.replaceAll(
    RegExp(r'[A-Za-z0-9+/=_-]{24,}'),
    '…',
  );
  if (text.length > maxLength) {
    text = '${text.substring(0, maxLength).trimRight()}…';
  }
  return text;
}
