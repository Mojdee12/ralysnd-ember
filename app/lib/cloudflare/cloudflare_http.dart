/// Build 2175 (component 2/6): the Cloudflare HTTP layer — the
/// `java.net`/`HttpURLConnection` equivalent on the Dart side
/// (dart:io HttpClient): JSON calls, hand-built multipart worker
/// upload, Cloudflare envelope error extraction, and the 429/1015
/// rate-limit surfacing the donor shows in the UI.
///
/// No OkHttp anywhere in Ember; every call here is plain dart:io.
/// The Kotlin side has the same shape in
/// `CloudflareApi.kt` (HttpsURLConnection) for the native route.
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' show Random;

/// A Cloudflare-side failure, with the pieces the UI needs: the HTTP
/// status, Cloudflare's own error code when one came back, and a
/// readable message. [isRateLimited] is true for HTTP 429 and for
/// error 1015 (Cloudflare rate-limits WARP registration through
/// Workers — the donor surfaces this, never hides it).
class CloudflareApiException implements Exception {
  CloudflareApiException(this.message, {this.status, this.cfCode});

  final String message;
  final int? status;
  final int? cfCode;

  bool get isRateLimited => status == 429 || cfCode == 1015;

  @override
  String toString() => 'CloudflareApiException(${status ?? '?'}): $message';
}

/// Cloudflare's `errors[0].message`, else the first 160 chars of the
/// body (donor `CfWorkers.cfMessage`).
String cfMessage(String? body) {
  final text = body ?? '';
  try {
    final parsed = jsonDecode(text);
    if (parsed is Map<String, dynamic>) {
      final errors = parsed['errors'];
      if (errors is List && errors.isNotEmpty) {
        final first = errors.first;
        if (first is Map<String, dynamic>) {
          final m = (first['message'] as String?) ?? '';
          if (m.isNotEmpty) return m;
          final code = first['code'];
          if (code != null) return 'Cloudflare error $code';
        }
      }
    }
  } catch (_) {}
  return text.length > 160 ? text.substring(0, 160) : text;
}

/// Extract Cloudflare's numeric error code from a body, if any.
int? cfErrorCode(String? body) {
  try {
    final parsed = jsonDecode(body ?? '');
    if (parsed is Map<String, dynamic>) {
      final errors = parsed['errors'];
      if (errors is List && errors.isNotEmpty) {
        final first = errors.first;
        if (first is Map<String, dynamic>) {
          return (first['code'] as num?)?.toInt();
        }
      }
    }
  } catch (_) {}
  return null;
}

/// Retry [attempt] on transient transport failures (a dropped
/// connection, a timeout) — but only for idempotent methods
/// (GET/PUT/DELETE/HEAD/OPTIONS). A POST retried after a timeout
/// that landed after the server committed would duplicate the
/// resource: a second `POST /users` fails `username_taken` even
/// though the user was created, a second `POST /configs` creates a
/// duplicate config (review H2 — the donor warns Studio config
/// creation "takes longer than the old limit"). The deploy path's
/// calls are idempotent by construction (create-or-find by
/// title/name, same-name upload, enable), so a retry never
/// duplicates a resource there. API refusals ([CloudflareApiException])
/// and any other error are never retried.
/// [delay] is injectable so tests run it at zero delay.
Future<T> withTransportRetry<T>(
  Future<T> Function() attempt, {
  String? method,
  int maxAttempts = 3,
  Duration Function(int attempt)? delay,
}) async {
  final waitFor = delay ?? ((n) => Duration(milliseconds: 500 * n));
  final attempts = maxAttempts < 1 ? 1 : maxAttempts;
  final idempotent = method == null ||
      const {'GET', 'PUT', 'DELETE', 'HEAD', 'OPTIONS'}
          .contains(method.toUpperCase());
  Object? lastError;
  for (var n = 1; n <= attempts; n++) {
    try {
      return await attempt();
    } on SocketException catch (e) {
      lastError = e;
    } on TimeoutException catch (e) {
      lastError = e;
    } on HttpException catch (e) {
      lastError = e;
    }
    // A non-idempotent call runs exactly once: a retry could
    // duplicate what the first attempt already committed.
    if (!idempotent || n >= attempts) break;
    await Future.delayed(waitFor(n));
  }
  throw lastError!;
}

/// The minimal HTTP surface the Cloudflare code needs, so tests can
/// substitute a fake without a network.
abstract interface class CloudflareHttp {
  Future<({int status, String body})> request(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
    Duration timeout,
  });

  Future<({int status, String body})> uploadMultipart(
    Uri url, {
    required Map<String, String> headers,
    required String metadataJson,
    required List<({String filename, String contentType, String content})> files,
    Duration timeout,
  });
}

/// The real transport: dart:io HttpClient, one client per call site
/// (short-lived, closed after each request — the donor does the same
/// with its per-call OkHttp clients on the deploy path).
class DartCloudflareHttp implements CloudflareHttp {
  DartCloudflareHttp({HttpClient? client, this._retryDelay}) : _client = client;

  final HttpClient? _client;

  /// Delay between transport retries (zero in tests).
  final Duration Function(int attempt)? _retryDelay;

  HttpClient _newClient() => _client ?? HttpClient();

  @override
  Future<({int status, String body})> request(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
    Duration timeout = const Duration(seconds: 30),
  }) async {
    final client = _newClient();
    final owned = _client == null;
    try {
      return await withTransportRetry(
        () async {
          final req = await client.openUrl(method, url).timeout(timeout);
          headers?.forEach(req.headers.set);
          if (body != null) {
            req.headers.contentType = ContentType.json;
            req.write(body);
          }
          final resp = await req.close().timeout(timeout);
          final text = await resp.transform(utf8.decoder).join().timeout(timeout);
          return (status: resp.statusCode, body: text);
        },
        method: method,
        delay: _retryDelay,
      );
    } finally {
      if (owned) client.close(force: true);
    }
  }

  @override
  Future<({int status, String body})> uploadMultipart(
    Uri url, {
    required Map<String, String> headers,
    required String metadataJson,
    required List<({String filename, String contentType, String content})> files,
    Duration timeout = const Duration(seconds: 60),
  }) async {
    final built = buildMultipartBody(metadataJson: metadataJson, files: files);
    final client = _newClient();
    final owned = _client == null;
    try {
      return await withTransportRetry(
        () async {
          final req = await client.openUrl('PUT', url).timeout(timeout);
          headers.forEach(req.headers.set);
          req.headers.set('Content-Type', built.contentType);
          req.add(built.bytes);
          final resp = await req.close().timeout(timeout);
          final text = await resp.transform(utf8.decoder).join().timeout(timeout);
          return (status: resp.statusCode, body: text);
        },
        method: 'PUT',
        delay: _retryDelay,
      );
    } finally {
      if (owned) client.close(force: true);
    }
  }
}

/// The multipart body for a worker-script upload: the `metadata`
/// part first, then one part per file, under a random boundary.
/// Pure, so the plugin transport builds byte-identical bodies to
/// the direct one (and the contract test pins the shape).
({List<int> bytes, String contentType}) buildMultipartBody({
  required String metadataJson,
  required List<({String filename, String contentType, String content})> files,
}) {
  final boundary = '----ember${Random.secure().nextInt(1 << 32).toRadixString(16)}'
      '${DateTime.now().microsecondsSinceEpoch.toRadixString(16)}';
  final out = StringBuffer();
  void part(String name, String filename, String contentType, String content) {
    out.write('--$boundary\r\n');
    out.write('Content-Disposition: form-data; name="$name"; filename="$filename"\r\n');
    out.write('Content-Type: $contentType\r\n\r\n');
    out.write(content);
    out.write('\r\n');
  }

  part('metadata', 'metadata.json', 'application/json', metadataJson);
  for (final f in files) {
    part(f.filename, f.filename, f.contentType, f.content);
  }
  out.write('--$boundary--\r\n');
  return (
    bytes: utf8.encode(out.toString()),
    contentType: 'multipart/form-data; boundary=$boundary',
  );
}

/// A JSON GET/POST/PUT/PATCH/DELETE against the Cloudflare API that
/// throws [CloudflareApiException] on any non-2xx status.
Future<Map<String, dynamic>> cloudflareJson(
  CloudflareHttp http,
  String method,
  Uri url, {
  required Map<String, String> headers,
  String? body,
  Duration timeout = const Duration(seconds: 30),
}) async {
  final r = await http.request(
    method,
    url,
    headers: headers,
    body: body,
    timeout: timeout,
  );
  if (r.status < 200 || r.status >= 300) {
    throw CloudflareApiException(
      'HTTP ${r.status}: ${cfMessage(r.body)}',
      status: r.status,
      cfCode: cfErrorCode(r.body),
    );
  }
  try {
    final parsed = jsonDecode(r.body);
    if (parsed is Map<String, dynamic>) return parsed;
    return {};
  } catch (_) {
    return {};
  }
}
