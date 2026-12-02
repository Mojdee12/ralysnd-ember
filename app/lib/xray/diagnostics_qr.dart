/// Build 2162 (item 10): diagnostics pull by QR — the LAN
/// server behind the QR dialog. Privacy shape is binding
/// (the owner's standing privacy law): the ONLY payload
/// ever served is the one-tap problem report text
/// (problem_report.dart's oneTapReportText — a structured
/// digest with no addresses, links or credentials by
/// construction). Raw logs are never served. The server
/// exists ONLY while its dialog is open, binds the LAN
/// address on an ephemeral port, and answers the payload
/// at exactly one path carrying a 256-bit random token;
/// every other path is a 404. Nothing here runs while the
/// diagnosticsQrPull gate is off — the dialog is the only
/// caller and it is gated at its row.

import 'dart:async';
import 'dart:io';
import 'dart:math';

/// A fresh 256-bit token (64 hex chars) for one dialog
/// session. A new token per opening: a photographed QR
/// from an earlier session is dead once that dialog closed
/// (and its token is never reused anyway).
String newDiagnosticsQrToken() {
  final random = Random.secure();
  final bytes = List<int>.generate(32, (_) => random.nextInt(256));
  return bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
}

/// The single served path for [token].
String diagnosticsQrPath(String token) => '/$token';

/// The URL the QR encodes.
String diagnosticsQrUrl(String host, int port, String token) =>
    'http://$host:$port${diagnosticsQrPath(token)}';

/// The pure seam the handler is built on: the payload for
/// [path] when — and only when — it is exactly the token
/// path; null (→ 404) for everything else.
String? diagnosticsQrPayloadFor(String path, String token, String payload) =>
    path == diagnosticsQrPath(token) ? payload : null;

/// Build 2162 fix round (W-6): the server's lifetime
/// budget — at most this many SUCCESSFUL payload downloads,
/// and at most this long since it started, whichever comes
/// first; then it closes itself even if its dialog is still
/// open (on a TV a dialog can stay up all night, and the URL
/// under the QR is a bearer credential for as long as the
/// server answers). Four downloads covers the pull device
/// plus a retry or two; ten minutes covers a user fetching
/// a second device.
const diagnosticsQrMaxDownloads2162 = 4;
const diagnosticsQrMaxLifetime2162 = Duration(minutes: 10);

/// Whether the server's budget is spent: [downloads] is the
/// count of successful payload serves so far and [elapsed]
/// the time since the server started. Pure, so the budget
/// rule is testable without a server.
bool diagnosticsQrBudgetSpent2162({
  required int downloads,
  required Duration elapsed,
}) =>
    downloads >= diagnosticsQrMaxDownloads2162 ||
    elapsed >= diagnosticsQrMaxLifetime2162;

/// Serves [payload] at the token path and 404s everything
/// else. Extracted so tests can drive it over a real
/// HttpServer without the dialog. [onServed] fires after a
/// successful payload serve (the budget counter's hook).
Future<void> handleDiagnosticsQrRequest(
  HttpRequest request, {
  required String token,
  required String payload,
  void Function()? onServed,
}) async {
  final body = request.method == 'GET'
      ? diagnosticsQrPayloadFor(request.uri.path, token, payload)
      : null;
  if (body == null) {
    request.response.statusCode = HttpStatus.notFound;
    request.response.write('not found');
  } else {
    request.response.statusCode = HttpStatus.ok;
    request.response.headers.contentType = ContentType.text;
    request.response.write(body);
  }
  await request.response.close();
  if (body != null) onServed?.call();
}

/// A running diagnostics-pull server: created by the
/// dialog, closed by it (dispose/pop) — or by its own
/// budget (W-6), whichever comes first. close() routes
/// through the same idempotent closeOnce that the budget
/// uses, so the expiry timer is always cancelled with the
/// server (confirmation re-review W-6 remainder: the first
/// cut let the timer outlive an early dialog close).
class DiagnosticsQrServer {
  DiagnosticsQrServer._(this._port, this.token, this.url, this._closeOnce);

  final int _port;
  final String token;
  final String url;
  final Future<void> Function() _closeOnce;

  int get port => _port;

  Future<void> close() => _closeOnce();
}

/// Binds [host] on an ephemeral port and serves [payload]
/// at a fresh token path until [DiagnosticsQrServer.close]
/// is called or the W-6 budget (downloads / lifetime) is
/// spent, whichever comes first.
Future<DiagnosticsQrServer> startDiagnosticsQrServer({
  required String host,
  required String payload,
}) async {
  final token = newDiagnosticsQrToken();
  final server = await HttpServer.bind(host, 0);
  final startedAt = DateTime.now();
  var downloads = 0;
  var closed = false;
  Timer? expiry;
  Future<void> closeOnce() async {
    if (closed) return;
    closed = true;
    expiry?.cancel();
    try {
      await server.close(force: true);
    } catch (_) {
      // The dialog may have closed it first — already gone
      // is the state this call wanted anyway.
    }
  }

  // The absolute expiry: one timer for the server's whole
  // life, always cancelled by closeOnce (whichever close
  // comes first — budget, expiry, or the dialog's own).
  expiry = Timer(diagnosticsQrMaxLifetime2162, () {
    unawaited(closeOnce());
  });
  server.listen(
    (request) => unawaited(() async {
      if (diagnosticsQrBudgetSpent2162(
        downloads: downloads,
        elapsed: DateTime.now().difference(startedAt),
      )) {
        await closeOnce();
        return;
      }
      // Reserve the download slot BEFORE serving
      // (confirmation re-review W-6 remainder: check-then-
      // serve let concurrent requests exceed the budget).
      // Only a request that will actually be served the
      // payload reserves; 404s stay free.
      final willServe = request.method == 'GET' &&
          request.uri.path == diagnosticsQrPath(token);
      if (willServe) downloads++;
      await handleDiagnosticsQrRequest(
        request,
        token: token,
        payload: payload,
        onServed: () {
          if (diagnosticsQrBudgetSpent2162(
            downloads: downloads,
            elapsed: DateTime.now().difference(startedAt),
          )) {
            unawaited(closeOnce());
          }
        },
      );
    }()),
  );
  return DiagnosticsQrServer._(
    server.port,
    token,
    diagnosticsQrUrl(host, server.port, token),
    closeOnce,
  );
}
