/// Delta (incremental) in-app update packages (build 2183,
/// feature #1 — source: NotDev-VPN's incremental updater).
///
/// The updater downloads only the changed part of the new
/// build instead of the whole APK. This file is the pure
/// half: the delta format, the asset pick, and the
/// verification. The network half lives in
/// [EmberUpdater.download] (ui/ember/ember_updater.dart).
///
/// FORMAT ("EMBERDELTA v1"): a delta is a list of chunk
/// replacements over a base APK the device already holds
/// (the current build's APK, kept in updates/ by the
/// updater's one-previous-build sweep):
///
///   magic   8 bytes  "EMBERDL1"
///   total   u64 BE   the patched APK's byte length
///   sha256  32 bytes the patched APK's SHA-256
///   count   u32 BE   number of chunks
///   per chunk: offset u64 BE, length u32 BE, bytes
///
/// A chunk replaces [length] bytes of the base at [offset];
/// chunks must be in strictly increasing offset order, must
/// not overlap, and must stay inside [total]. Applying a
/// delta to any other base (or a tampered delta) fails the
/// trailing SHA-256 check, and the updater then falls back
/// to the full download — a bad delta can never produce an
/// installable file.
///
/// No release ships a `.delta` asset yet (CI publishes only
/// the full APK), so today the delta path is inert: the
/// picker finds no delta asset and the updater downloads
/// whole, exactly as before. The format is documented here
/// so the release pipeline can start publishing
/// `RalysndEmber2-<from>-to-<to>.delta` assets; until one
/// exists, enabling the toggle changes nothing observable.
/// The toggle itself defaults OFF (AppSettings
/// .deltaUpdatesEnabled).
library;

import 'dart:typed_data';

import 'sha256.dart';

/// The delta asset's file-name suffix.
const String emberDeltaAssetSuffix = '.delta';

/// The hex digest of [bytes] as raw bytes.
List<int> _sha256Bytes(List<int> bytes) {
  final hex = (Sha256()..add(bytes)).hex();
  return [
    for (var i = 0; i < hex.length; i += 2)
      int.parse(hex.substring(i, i + 2), radix: 16),
  ];
}

/// The delta asset for a release tag: the file CI publishes
/// beside the full APK, e.g.
/// `RalysndEmber2-v2182-to-v2183.delta`. The exact from/to
/// tags do not matter to the picker — any asset whose name
/// starts with `RalysndEmber2-` and ends with `.delta`
/// qualifies; the patched bytes are verified against the
/// feed's size + digest regardless of what the name claims.
bool isEmberDeltaAssetName(String name) =>
    name.startsWith('RalysndEmber2-') &&
    name.endsWith(emberDeltaAssetSuffix);

/// The delta asset of [assets] (GitHub release-asset maps),
/// or null when the release ships none. When several are
/// present the first wins — a release publishes at most one
/// delta (from the previous build to this one).
({String url, int size, String digest})? pickEmberDeltaAsset(
  List<dynamic> assets,
) {
  for (final a in assets) {
    if (a is! Map) continue;
    final name = a['name'];
    if (name is! String || !isEmberDeltaAssetName(name)) continue;
    final url = a['browser_download_url'];
    if (url is! String || url.isEmpty) continue;
    var size = 0;
    if (a['size'] is int) size = a['size'] as int;
    var digest = '';
    final d = a['digest'];
    if (d is String) {
      digest = d.toLowerCase().startsWith('sha256:')
          ? d.substring(7).toLowerCase()
          : d.toLowerCase();
    }
    return (url: url, size: size, digest: digest);
  }
  return null;
}

/// Builds a v1 delta turning [base] into [target]: 4 KiB
/// blocks that differ are emitted as chunks (adjacent
/// differing blocks merge). Pure, so the round-trip is
/// unit-testable; CI's publisher uses the same shape.
Uint8List buildEmberDelta(Uint8List base, Uint8List target) {
  const block = 4096;
  final out = BytesBuilder(copy: false);
  out.add('EMBERDL1'.codeUnits);
  final total = ByteData(8)..setUint64(0, target.length);
  out.add(total.buffer.asUint8List());
  final targetHash = _sha256Bytes(target);
  out.add(targetHash);
  // Collect differing ranges first so the count is known.
  final ranges = <(int, int)>[];
  var i = 0;
  while (i < target.length) {
    final end = (i + block).clamp(0, target.length);
    var differs = false;
    for (var j = i; j < end; j++) {
      final b = j < base.length ? base[j] : 0;
      if (b != target[j]) {
        differs = true;
        break;
      }
    }
    if (differs) {
      if (ranges.isNotEmpty && ranges.last.$2 == i) {
        ranges[ranges.length - 1] = (ranges.last.$1, end);
      } else {
        ranges.add((i, end));
      }
    }
    i = end;
  }
  // A longer target's tail past the base is one range too.
  if (target.length > base.length && ranges.isEmpty) {
    ranges.add((base.length, target.length));
  }
  final count = ByteData(4)..setUint32(0, ranges.length);
  out.add(count.buffer.asUint8List());
  for (final (start, end) in ranges) {
    final off = ByteData(8)..setUint64(0, start);
    out.add(off.buffer.asUint8List());
    final len = ByteData(4)..setUint32(0, end - start);
    out.add(len.buffer.asUint8List());
    out.add(target.sublist(start, end));
  }
  return out.takeBytes();
}

/// Applies v1 [delta] bytes to [base] and returns the
/// patched bytes, or null when the delta is malformed, its
/// chunks are out of order / overlapping / out of range, or
/// the patched bytes do not hash to the delta's own
/// SHA-256. A null here is the updater's "fall back to the
/// full download" signal — never an installable file.
Uint8List? applyEmberDelta(Uint8List base, Uint8List delta) {
  try {
    if (delta.length < 8 + 8 + 32 + 4) return null;
    if (String.fromCharCodes(delta.sublist(0, 8)) != 'EMBERDL1') {
      return null;
    }
    final view = ByteData.sublistView(delta);
    final total = view.getUint64(8);
    final expectedHash = delta.sublist(16, 48);
    final count = view.getUint32(48);
    var pos = 52;
    final patched = Uint8List(total);
    // The base covers the patched file up to its own length;
    // bytes past the base must be supplied by chunks.
    for (var i = 0; i < total && i < base.length; i++) {
      patched[i] = base[i];
    }
    var prevEnd = -1;
    for (var c = 0; c < count; c++) {
      if (pos + 12 > delta.length) return null;
      final offset = view.getUint64(pos);
      final length = view.getUint32(pos + 8);
      pos += 12;
      if (offset > total || length > total - offset) return null;
      if (pos + length > delta.length) return null;
      if (offset <= prevEnd && c > 0) return null; // overlap / unordered
      prevEnd = (offset + length).toInt() - 1;
      patched.setRange(
        offset.toInt(),
        (offset + length).toInt(),
        delta.sublist(pos, pos + length),
      );
      pos += length;
    }
    if (pos != delta.length) return null; // trailing bytes
    final got = _sha256Bytes(patched);
    for (var i = 0; i < 32; i++) {
      if (got[i] != expectedHash[i]) return null;
    }
    return patched;
  } catch (_) {
    return null;
  }
}

/// True when [patched] is the release the feed describes:
/// its length is the feed's APK size (when published) and
/// its SHA-256 is the feed's digest (when published). Both
/// must be present for a full pass — a delta-patched file
/// offered with no digest to check against is refused,
/// exactly like a fresh download with no digest is only
/// ever offered as UNVERIFIED.
bool verifyPatchedApk(
  Uint8List patched, {
  required int expectedSize,
  required String expectedDigest,
}) {
  if (expectedSize <= 0 || expectedDigest.isEmpty) return false;
  if (patched.length != expectedSize) return false;
  final hasher = Sha256()..add(patched);
  return hasher.hex() == expectedDigest.toLowerCase();
}
