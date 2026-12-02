/// Build 2162 (item 8, ThroneForAndroid v2.1.0 "Use network
/// gateway"): the connect-time address substitution for a
/// SOCKS profile whose [Profile.addressMode] is 'gateway'.
///
/// The feature is an address-resolution MODE, not a new
/// outbound shape: the profile's stored address is left
/// exactly as stored (it may be empty or stale — in gateway
/// mode it is never dialed), and the controller resolves the
/// current network's default gateway through the platform
/// channel (XrayPlatform.getDefaultGateway) and substitutes
/// it on the CONNECT-TIME COPY before buildTunnelConfig.
/// The builder and the share-link codec stay untouched, so
/// a gateway profile's emitted config is an ordinary SOCKS
/// outbound to gateway:port.
///
/// DEFAULT OFF: addressMode defaults to 'fixed' and every
/// profile stored by an earlier build reads back 'fixed';
/// a fixed profile never triggers a gateway resolution
/// (zero runtime cost — no channel call, no copy).

import 'dart:io';

import 'xray_models.dart';

/// True when [p] dials the current network's gateway
/// instead of its stored address. SOCKS-only (fix round
/// N-6), matching the editor, which offers the mode only
/// for SOCKS: a hand-restored store that puts another
/// protocol into gateway mode no longer gets its address
/// silently substituted on the connect path — it dials
/// its stored address like any fixed profile.
bool profileUsesGateway(Profile p) =>
    p.addressMode == 'gateway' && p.protocol == Protocol.socks;

/// Build 2162 fix round (W-3): whether [gateway] is a
/// parseable IP address (IPv4 or IPv6). A zone id
/// ('fe80::1%wlan0') is stripped before parsing — the core
/// cannot dial a zoned literal, but the address part is a
/// real gateway address. Anything else (a hostname, a
/// malformed string) is NOT accepted as a gateway: the
/// platform reports gateway ADDRESSES, so a non-address
/// answer is a platform error, not a dial target.
bool isGatewayAddress2162(String gateway) {
  var gw = gateway.trim();
  final zone = gw.indexOf('%');
  if (zone > 0) gw = gw.substring(0, zone);
  if (gw.isEmpty) return false;
  return InternetAddress.tryParse(gw) != null;
}

/// The gateway string to substitute: the address part of
/// [gateway] (zone id stripped), or null when [gateway] is
/// not an IP address at all.
String? gatewayAddressPart2162(String? gateway) {
  final gw = gateway?.trim() ?? '';
  if (!isGatewayAddress2162(gw)) return null;
  final zone = gw.indexOf('%');
  return zone > 0 ? gw.substring(0, zone) : gw;
}

/// The dial profile for a connect attempt: [dial] itself
/// when it is not a gateway profile (no copy, no cost);
/// a copy of [dial] with its address replaced by [gateway]
/// when it is one and [gateway] is a valid IP address
/// (W-3: any non-empty string used to be accepted verbatim
/// and surfaced as a cryptic core rejection); null when it
/// is a gateway profile and [gateway] is null/empty/not an
/// address — the caller must FAIL the connect rather than
/// dial the stored (stale or empty) address. [dial] is
/// never mutated.
Profile? gatewayDialProfile(Profile dial, String? gateway) {
  if (!profileUsesGateway(dial)) return dial;
  final gw = gatewayAddressPart2162(gateway);
  if (gw == null) return null;
  return dial.copy()..address = gw;
}
