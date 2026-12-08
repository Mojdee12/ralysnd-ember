/// Build 2175 (component 2): the Dart client for the Kotlin
/// `WarpApiFront` port — the camouflaged route to Cloudflare's WARP
/// API (hand-driven SSLEngine, split ClientHello, random edge
/// 141.101.113.0/24 + proven edges, 45 s total deadline), exposed
/// through the already-registered `WarpCountryPlugin` channel
/// (`frontExchange`). No new MainActivity edit.
///
/// The front is one leg of the registration route order
/// (direct → worker → front): the donor's `WarpIdRelay.call()` sends
/// a `front:` base over `WarpApiFront` instead of OkHttp, and the
/// Dart `WarpIdRelay.provisionFull` does the same through this
/// client. When the plugin has no such method (tests, non-Android,
/// an older build) [exchange] returns null and the caller falls
/// through to the next route instead of failing.
library;

import 'dart:convert';

import 'package:flutter/services.dart';

import '../warp_country/warp_country.dart';

/// The Dart client for the Kotlin `WarpApiFront` port.
class WarpApiFrontClient {
  WarpApiFrontClient({MethodChannel? channel})
      : channel = channel ?? const MethodChannel(kWarpCountryChannel);

  final MethodChannel channel;

  /// One HTTP/1.1 exchange with the WARP API over the camouflaged
  /// route. Returns null when the plugin is missing; throws
  /// [PlatformException] when the front itself failed (the caller
  /// treats that as this route failing and tries the next one).
  Future<({int status, String body, String route})?> exchange(
    String method,
    String path,
    Map<String, String> headers,
    String body,
  ) async {
    try {
      final m = await channel.invokeMapMethod<dynamic, dynamic>(
        'frontExchange',
        {
          'method': method,
          'path': path,
          'headers': headers,
          'bodyBase64': base64Encode(utf8.encode(body)),
        },
      );
      if (m == null) return null;
      return (
        status: (m['status'] as num?)?.toInt() ?? 0,
        body: m['body'] as String? ?? '',
        route: m['route'] as String? ?? '',
      );
    } on MissingPluginException {
      return null;
    }
  }
}
