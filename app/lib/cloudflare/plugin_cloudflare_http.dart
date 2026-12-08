/// Build 2175 (component 2/6): the Cloudflare HTTP layer over the
/// Kotlin `WorkerRoute` port — the healthy-first route for the app's
/// own Cloudflare calls (account API, worker deploy), exposed
/// through the already-registered `WarpCountryPlugin` channel
/// (`cloudflareRequest`). No new MainActivity edit.
///
/// The Kotlin side orders `*.workers.dev` / `api.cloudflare.com`
/// addresses healthy-first (DNS answer + proven edges + IPv6
/// samples, each checked with a real request) and splits the first
/// TLS ClientHello (`CfFront.socketFactory`), so a deploy reaches
/// Cloudflare on lines where the plain Dart transport is filtered
/// by name or handed a dead address. When the plugin has no such
/// method (tests, non-Android, an older build) every call falls
/// back to [DartCloudflareHttp] — the deploy then behaves exactly
/// as before, direct.
library;

import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';

import '../warp_country/warp_country.dart';
import 'cloudflare_http.dart';

/// The Cloudflare transport over the Kotlin healthy-first route,
/// with a direct Dart fallback when the plugin is missing.
class PluginCloudflareHttp implements CloudflareHttp {
  PluginCloudflareHttp({MethodChannel? channel, CloudflareHttp? fallback})
      : channel = channel ?? const MethodChannel(kWarpCountryChannel),
        _fallback = fallback ?? DartCloudflareHttp();

  final MethodChannel channel;
  final CloudflareHttp _fallback;

  /// One exchange through the plugin; null when the plugin has no
  /// such method (the caller then uses the fallback).
  Future<({int status, String body})?> _viaPlugin({
    required String method,
    required Uri url,
    required Map<String, String> headers,
    List<int>? body,
    Duration timeout = const Duration(seconds: 30),
  }) async {
    try {
      final m = await channel
          .invokeMapMethod<dynamic, dynamic>('cloudflareRequest', {
            'method': method,
            'url': url.toString(),
            'headers': headers,
            if (body != null) 'bodyBase64': base64Encode(body),
            'timeoutMs': timeout.inMilliseconds,
          })
          .timeout(timeout + const Duration(seconds: 10));
      if (m == null) return null;
      return (
        status: (m['status'] as num?)?.toInt() ?? 0,
        body: m['body'] as String? ?? '',
      );
    } on MissingPluginException {
      return null;
    } on PlatformException {
      // Build 2178: the Kotlin route itself could not reach the host
      // (its `result.error` path) — that is a transport failure, not
      // an API answer, so the direct transport gets its turn rather
      // than the deploy dying on a route the other transport might
      // carry. An API refusal still comes back as a status + body
      // through the Ok path above, never here.
      return null;
    } on TimeoutException {
      // The Kotlin side hung past its deadline; direct gets a turn.
      return null;
    }
  }

  @override
  Future<({int status, String body})> request(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
    Duration timeout = const Duration(seconds: 30),
  }) async {
    final via = await _viaPlugin(
      method: method,
      url: url,
      headers: headers ?? {},
      body: body == null ? null : utf8.encode(body),
      timeout: timeout,
    );
    if (via != null) return via;
    return _fallback.request(
      method,
      url,
      headers: headers,
      body: body,
      timeout: timeout,
    );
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
    final via = await _viaPlugin(
      method: 'PUT',
      url: url,
      headers: {...headers, 'Content-Type': built.contentType},
      body: built.bytes,
      timeout: timeout,
    );
    if (via != null) return via;
    return _fallback.uploadMultipart(
      url,
      headers: headers,
      metadataJson: metadataJson,
      files: files,
      timeout: timeout,
    );
  }
}
