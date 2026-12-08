/// Build 2175 (component 5): the DATA applier — a Dart port of the
/// donor's `CfShape` (scanner/engines/cfnet/CfShape.kt). It turns a
/// [ShapeSpec] into edits on an Xray `streamSettings` object's TLS
/// block. This is the one place the DATA-layer handshakes are defined.
///
/// What each shape sets on `tlsSettings`:
///  - CHROME: fingerprint chrome, nothing else.
///  - FRAG_FP: fingerprint `unsafe` + PattNG's semi-python cipher list
///    + the tlshello finalmask, so the core dials with Go's TLS (where
///    the list counts) and cuts the first flight. ALPN is written
///    explicitly because `unsafe` offers it as-is.
///  - FRAG_CHROME: fingerprint chrome + the SAME tlshello finalmask.
///  - ECH: fingerprint chrome + echConfigList, no finalmask.
///  - AS_IS: nothing — the config's own handshake, proven as written.
///  - FIREFOX / SAFARI / RANDOMIZED / IOS / EDGE / ANDROID: that uTLS
///    fingerprint, nothing else.
///  - XHTTP_*: for an XHTTP config only — the HTTP version (one-entry
///    ALPN) and the XHTTP mode.
///  - MASQUE_H2 / WARP / CHAIN_*: not an Xray TLS shape — [apply]
///    returns false and the engine starts a different core instead.
///
/// The applier is pure JSON in / JSON out. Feeding the modified config
/// to a live core goes through the existing config path (the caller
/// owns that); this file never starts an engine.
///
/// Build 2176: added the two missing pure helpers from the donor's
/// `CfShape` — [cfUpgradeEch] and [cfLiteralFamily] — with tests.
library;

import 'dart:convert';

import 'cf_model.dart';

/// PattNG's `semi-python-cipherSuites`, as the field holds it (Go's
/// names joined by ':').
const String cfCipherSuitesSemiPython =
    'TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384:TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384:'
    'TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256:TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256:'
    'TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305_SHA256:TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305_SHA256:'
    'TLS_ECDHE_ECDSA_WITH_AES_256_CBC_SHA:TLS_ECDHE_RSA_WITH_AES_256_CBC_SHA:'
    'TLS_ECDHE_ECDSA_WITH_AES_128_CBC_SHA256:TLS_ECDHE_RSA_WITH_AES_128_CBC_SHA256';

/// The ECH outer name + resolver this app uses.
const String cfEchDefault = 'cloudflare-ech.com+udp://1.1.1.1';

/// A link's `cs` / `fm` preset names (the developer's client writes
/// them and so does the Windows app).
const String cfCsPreset = 'semi-python';
const String cfFmPreset = 'tlshello-0-len';
const String cfFmPresetV1 = 'tlshello-5-94-1';

Map<String, dynamic> _fragment(
  String packets,
  List<String> lengths,
  List<String> delays,
  String maxSplit,
) =>
    {
      'type': 'fragment',
      'settings': {
        'packets': packets,
        'lengths': lengths,
        'delays': delays,
        'maxSplit': maxSplit,
      },
    };

/// PattNG's finalMask preset `tlshello-0-len`: an empty first record,
/// 104 bytes, then the rest cut again.
Map<String, dynamic> finalMaskTlsHello() => {
      'tcp': [
        _fragment('tlshello', ['0', '104', '1'], ['0'], '0'),
        _fragment('1-1', ['114', '1'], ['1'], '11'),
      ],
    };

/// The older F&F mask, `tlshello-5-94-1`.
Map<String, dynamic> finalMaskTlsHelloV1() => {
      'tcp': [
        _fragment('tlshello', ['5', '94', '1'], ['0'], '0'),
        _fragment('1-1', ['109', '1'], ['1'], '355'),
      ],
    };

/// A link's `cs`: the preset name expanded to the cipher list,
/// anything else exactly as written.
String resolveCipherSuites(String? value) {
  final v = (value ?? '').trim();
  return v.toLowerCase() == cfCsPreset ? cfCipherSuitesSemiPython : v;
}

/// A link's own `ech` as the core should get it: Cloudflare's short
/// form (`cloudflare-ech.com+…`) becomes the fetched key when there
/// is one ([echValue], else [cfEchDefault]); anything else (a key,
/// another name) stays as written. The link itself keeps the short
/// form: the key rotates, and a stored link must not go stale.
/// Donor `CfShape.upgradeEch`.
String cfUpgradeEch(String value, {String Function()? echValue}) {
  final v = value.trim();
  if (v.toLowerCase().startsWith('cloudflare-ech.com+')) {
    return echValue?.call() ?? cfEchDefault;
  }
  return value;
}

/// The family of [address] when it is a literal IP — what a scanned
/// clean IP, and every config a combine builds on one, dials — or
/// null for a name. Donor `CfShape.literalFamily`.
CfFamily? cfLiteralFamily(String address) {
  var a = address.trim();
  // Donor `removeSurrounding("[", "]")`: only when both are present.
  if (a.length >= 2 && a.startsWith('[') && a.endsWith(']')) {
    a = a.substring(1, a.length - 1);
  }
  if (a.contains(':')) {
    final ok = a.split('').every((c) =>
        (c.codeUnitAt(0) >= 48 && c.codeUnitAt(0) <= 57) ||
        (c.codeUnitAt(0) >= 97 && c.codeUnitAt(0) <= 102) ||
        (c.codeUnitAt(0) >= 65 && c.codeUnitAt(0) <= 70) ||
        c == ':' ||
        c == '.');
    return ok ? CfFamily.v6 : null;
  }
  final parts = a.split('.');
  if (parts.length == 4 &&
      parts.every((p) =>
          p.isNotEmpty &&
          p.length <= 3 &&
          (int.tryParse(p) ?? -1) >= 0 &&
          (int.tryParse(p) ?? 256) <= 255)) {
    return CfFamily.v4;
  }
  return null;
}

/// A link's `fm`: a preset name or a JSON object as a finalmask; null
/// for anything else.
Map<String, dynamic>? resolveFinalMask(String? value) {
  final v = (value ?? '').trim();
  if (v.toLowerCase() == cfFmPreset) return finalMaskTlsHello();
  if (v.toLowerCase() == cfFmPresetV1) return finalMaskTlsHelloV1();
  if (v.startsWith('{')) {
    try {
      final parsed = jsonDecode(v);
      if (parsed is Map<String, dynamic>) return parsed;
    } catch (_) {}
  }
  return null;
}

/// Apply [spec]'s TLS shape to [stream] (which must already have a
/// `tlsSettings` — i.e. a TLS, not REALITY, outbound). [network] is
/// the transport ("ws"/"xhttp"/...), used for the ALPN rule.
/// Returns true when a shape was applied; false for the non-TLS
/// engine shapes (MASQUE/WARP/chains).
bool cfShapeApply(
  Map<String, dynamic> stream,
  ShapeSpec spec,
  String network, {
  String Function()? echValue,
}) {
  final tls = stream['tlsSettings'];
  if (tls is! Map<String, dynamic>) return false;
  switch (spec.shape) {
    case TunnelShape.asIs:
      return true;
    case TunnelShape.chrome:
      _applyFingerprint(tls, 'chrome');
      _clearFragAndEch(stream, tls);
      return true;
    case TunnelShape.fragFp:
      _applyFragFp(stream, tls, network);
      return true;
    case TunnelShape.fragChrome:
      _applyFingerprint(tls, 'chrome');
      tls.remove('echConfigList');
      stream['finalmask'] = finalMaskTlsHello();
      return true;
    case TunnelShape.ech:
      _applyEch(tls, echValue?.call() ?? cfEchDefault);
      stream.remove('finalmask');
      return true;
    case TunnelShape.firefox:
    case TunnelShape.safari:
    case TunnelShape.randomized:
    case TunnelShape.ios:
    case TunnelShape.edge:
    case TunnelShape.android:
      _applyFingerprint(tls, spec.shape.key);
      _clearFragAndEch(stream, tls);
      return true;
    case TunnelShape.xhttpH2:
      return _applyXhttp(stream, tls, network, 'h2', 'packet-up', fragment: false);
    case TunnelShape.xhttpH2Stream:
      return _applyXhttp(stream, tls, network, 'h2', 'stream-up', fragment: false);
    case TunnelShape.xhttpH11:
      return _applyXhttp(stream, tls, network, 'http/1.1', 'packet-up', fragment: false);
    case TunnelShape.xhttpH2Frag:
      return _applyXhttp(stream, tls, network, 'h2', 'packet-up', fragment: true);
    case TunnelShape.masqueH2:
    case TunnelShape.warp:
    case TunnelShape.chainTor:
    case TunnelShape.chainPsiphon:
      return false;
  }
}

void _applyFingerprint(Map<String, dynamic> tls, String fp) {
  tls['fingerprint'] = fp;
  tls.remove('cipherSuites'); // uTLS fingerprints ignore the list
}

void _clearFragAndEch(Map<String, dynamic> stream, Map<String, dynamic> tls) {
  stream.remove('finalmask');
  tls.remove('echConfigList');
}

/// The PattNG fragment + fingerprint handshake.
void _applyFragFp(Map<String, dynamic> stream, Map<String, dynamic> tls, String network) {
  tls['fingerprint'] = 'unsafe';
  tls['cipherSuites'] = cfCipherSuitesSemiPython;
  tls.remove('echConfigList');
  const http1Only = {'ws', 'httpupgrade'};
  if (http1Only.contains(network)) {
    tls['alpn'] = ['http/1.1'];
  } else if (network == 'xhttp' &&
      (tls['alpn'] is! List || (tls['alpn'] as List).isEmpty)) {
    tls['alpn'] = ['h2', 'http/1.1'];
  }
  stream.putIfAbsent('finalmask', finalMaskTlsHello);
}

/// The ECH handshake: chrome fingerprint, the ECH config list, and no
/// finalmask.
void _applyEch(Map<String, dynamic> tls, String echConfigList) {
  tls['fingerprint'] = 'chrome';
  tls.remove('cipherSuites');
  tls['echConfigList'] = echConfigList;
}

bool _applyXhttp(
  Map<String, dynamic> stream,
  Map<String, dynamic> tls,
  String network,
  String alpn,
  String mode, {
  required bool fragment,
}) {
  const xhttpNetworks = {'xhttp', 'splithttp'};
  if (!xhttpNetworks.contains(network)) return false;
  _applyFingerprint(tls, 'chrome');
  tls.remove('echConfigList');
  tls['alpn'] = [alpn];
  final key = stream.containsKey('splithttpSettings') && !stream.containsKey('xhttpSettings')
      ? 'splithttpSettings'
      : 'xhttpSettings';
  final x = (stream[key] as Map<String, dynamic>?) ?? <String, dynamic>{};
  stream[key] = x;
  x['mode'] = mode;
  if (fragment) {
    stream['finalmask'] = finalMaskTlsHello();
  } else {
    stream.remove('finalmask');
  }
  return true;
}

/// The link parameters that make a config carry [spec]'s handshake by
/// itself: `ech`, PattNG's `cs` and `fm`, `fp`, and for XHTTP `alpn`
/// and `mode`. A null value removes the parameter.
Map<String, String?> cfShapeLinkParams(ShapeSpec spec, String network) {
  const xhttpNetworks = {'xhttp', 'splithttp'};
  final xhttp = xhttpNetworks.contains(network);
  final mask = jsonEncode(finalMaskTlsHello());
  const plain = {'ech': null, 'cs': null, 'fm': null};
  switch (spec.shape) {
    case TunnelShape.asIs:
    case TunnelShape.masqueH2:
    case TunnelShape.warp:
    case TunnelShape.chainTor:
    case TunnelShape.chainPsiphon:
      return {};
    case TunnelShape.chrome:
    case TunnelShape.firefox:
    case TunnelShape.safari:
    case TunnelShape.randomized:
    case TunnelShape.ios:
    case TunnelShape.edge:
    case TunnelShape.android:
      return {...plain, 'fp': spec.shape.key};
    case TunnelShape.fragFp:
      return {'ech': null, 'cs': cfCipherSuitesSemiPython, 'fm': mask};
    case TunnelShape.fragChrome:
      return {'ech': null, 'cs': null, 'fm': mask, 'fp': 'chrome'};
    case TunnelShape.ech:
      return {'ech': cfEchDefault, 'cs': null, 'fm': null, 'fp': 'chrome'};
    case TunnelShape.xhttpH2:
      if (!xhttp) return {};
      return {...plain, 'fp': 'chrome', 'alpn': 'h2', 'mode': 'packet-up'};
    case TunnelShape.xhttpH2Stream:
      if (!xhttp) return {};
      return {...plain, 'fp': 'chrome', 'alpn': 'h2', 'mode': 'stream-up'};
    case TunnelShape.xhttpH11:
      if (!xhttp) return {};
      return {...plain, 'fp': 'chrome', 'alpn': 'http/1.1', 'mode': 'packet-up'};
    case TunnelShape.xhttpH2Frag:
      if (!xhttp) return {};
      return {'ech': null, 'cs': null, 'fm': mask, 'fp': 'chrome', 'alpn': 'h2', 'mode': 'packet-up'};
  }
}
