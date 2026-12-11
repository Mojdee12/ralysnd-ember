/// Delta (incremental) in-app update packages (build 2183,
/// feature #1 — source: NotDev-VPN's incremental updater).
///
/// The updater downloads only the changed part of the new
/// build instead of the whole APK. This file is the pure
/// half: the delta format, the asset pick, and the
/// verification. The network half lives in
/// [EmberUpdater.download] (ui/ember/ember_updater.dart).
///
/// FORMAT: a delta is a list of chunks over a base APK
/// the device already holds (the current build's APK,
/// kept in updates/ by the updater's eviction sweep):
///
///   magic   8 bytes  "EMBERDL2" (v1: "EMBERDL1")
///   total   u64 BE   the patched APK's byte length
///   sha256  32 bytes the patched APK's SHA-256
///   count   u32 BE   number of chunks
///   per chunk (v2): kind u8 (0 literal, 1 copy),
///     offset u64 BE, length u32 BE, then [length] bytes
///     (literal) or baseOffset u64 BE (copy)
///   per chunk (v1): offset u64 BE, length u32 BE, bytes
///
/// Chunks must be in strictly increasing offset order,
/// must not overlap, and must stay inside [total]; copy
/// sources must stay inside the base. Applying a delta
/// to any other base (or a tampered delta) fails the
/// trailing SHA-256 check, and the updater then falls
/// back to the full download — a bad delta can never
/// produce an installable file.
///
/// Build 2184 (M-1): v2 exists because v1 measured
/// useless on the real 2182 -> 2183 APKs — a
/// 248,054,185-byte delta for a 248,054,121-byte APK,
/// since zip entry offsets shift between builds and
/// every same-offset block differs. 287 of 298 entries
/// are byte-identical at shifted offsets, so v2 copy
/// chunks (segment copied from anywhere in the base)
/// bring the same pair to a 20,780,440-byte delta
/// (8.4%). CI (android.yml) retains the previous
/// release's APK from its GitHub release, builds
/// `RalysndEmber2-<from>-to-<to>.delta` with
/// scripts/make-ember-delta.py (the byte-compatible
/// twin of this file, zip-aware), self-verifies
/// build + apply + SHA-256 before upload, and the
/// artifact's delta is published beside the full APK.
/// The toggle defaults OFF (AppSettings
/// .deltaUpdatesEnabled); with it off, or with no delta
/// asset on the release, the updater downloads whole,
/// exactly as before.
library;

import 'dart:typed_data';

import 'sha256.dart';

/// The delta asset's file-name suffix.
const String emberDeltaAssetSuffix = '.delta';

/// Build 2184 (adversarial M-a): the hard ceiling on a
/// delta's declared patched size, checked BEFORE any
/// allocation. The header's `total` is attacker-controlled
/// (a tampered or hostile delta asset): up to this fix
/// applyEmberDelta allocated `Uint8List(total)` unchecked,
/// so a 52-byte delta claiming a multi-GB total forced a
/// multi-GB allocation (or an OOM kill) before the hash
/// check could refuse it. 512 MiB matches the updater's
/// emberUpdateApkMaxBytes download ceiling — far above
/// any real APK (~248 MB), far below a memory attack.
/// When the caller knows the feed's APK size it passes
/// [applyEmberDelta]'s expectedSize and that exact size
/// is the bound instead.
const int emberDeltaMaxPatchedBytes = 512 * 1024 * 1024;

/// The hex digest of [bytes] as raw bytes.
List<int> _sha256Bytes(List<int> bytes) {
  final hex = (Sha256()..add(bytes)).hex();
  return [
    for (var i = 0; i < hex.length; i += 2)
      int.parse(hex.substring(i, i + 2), radix: 16),
  ];
}

/// The from/to builds a delta asset name declares:
/// `RalysndEmber2-v2182-to-v2183.delta` → (2182, 2183).
/// The `v` prefixes are optional; anything else (no
/// `-to-`, non-numeric or oversized build numbers, a
/// from that is not below the to) is not a delta name
/// this picker trusts and returns null.
({int from, int to})? parseEmberDeltaAssetName(String name) {
  final m = RegExp(
    r'^RalysndEmber2-v?(\d+)-to-v?(\d+)\.delta$',
  ).firstMatch(name);
  if (m == null) return null;
  if (m.group(1)!.length > 9 || m.group(2)!.length > 9) return null;
  final from = int.tryParse(m.group(1)!);
  final to = int.tryParse(m.group(2)!);
  if (from == null || to == null || from >= to) return null;
  return (from: from, to: to);
}

/// True when [name] is a delta asset name with parseable
/// from/to builds (see [parseEmberDeltaAssetName]).
bool isEmberDeltaAssetName(String name) =>
    parseEmberDeltaAssetName(name) != null;

/// The delta asset of [assets] (GitHub release-asset maps)
/// that patches FROM [currentBuild] — and, when
/// [targetBuild] is known, TO that build — or null when
/// the release ships none that applies. A delta built
/// from any other base is skipped, never downloaded: it
/// cannot apply to this device's APK, so fetching it
/// would only waste the transfer before the hash check
/// refused it (the whole download is the fallback). An
/// unknown [currentBuild] (null) picks nothing — without
/// knowing the base, no delta can be shown to apply.
/// When several apply the first wins — a release
/// publishes at most one delta.
({String url, int size, String digest})? pickEmberDeltaAsset(
  List<dynamic> assets, {
  required int? currentBuild,
  int? targetBuild,
}) {
  if (currentBuild == null) return null;
  for (final a in assets) {
    if (a is! Map) continue;
    final name = a['name'];
    if (name is! String) continue;
    final declared = parseEmberDeltaAssetName(name);
    if (declared == null) continue;
    if (declared.from != currentBuild) continue;
    if (targetBuild != null && declared.to != targetBuild) continue;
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

/// Builds a v2 delta turning [base] into [target]:
/// 4 KiB blocks identical at the same offset become copy
/// chunks, differing blocks literal chunks (adjacent
/// runs merge). Pure, so the round-trip is unit-testable.
/// CI's publisher (scripts/make-ember-delta.py) emits
/// the same v2 shape with a zip-aware segmenter, which
/// is what makes real APK deltas small; this builder is
/// the format's reference, not the size optimizer.
Uint8List buildEmberDelta(Uint8List base, Uint8List target) {
  const block = 4096;
  // (isCopy, start, end) runs covering the whole target.
  final runs = <(bool, int, int)>[];
  var i = 0;
  while (i < target.length) {
    final end = (i + block).clamp(0, target.length);
    var same = end <= base.length;
    if (same) {
      for (var j = i; j < end; j++) {
        if (base[j] != target[j]) {
          same = false;
          break;
        }
      }
    }
    if (runs.isNotEmpty && runs.last.$1 == same && runs.last.$3 == i) {
      runs[runs.length - 1] = (same, runs.last.$2, end);
    } else {
      runs.add((same, i, end));
    }
    i = end;
  }
  final out = BytesBuilder(copy: false);
  out.add('EMBERDL2'.codeUnits);
  final total = ByteData(8)..setUint64(0, target.length);
  out.add(total.buffer.asUint8List());
  out.add(_sha256Bytes(target));
  final count = ByteData(4)..setUint32(0, runs.length);
  out.add(count.buffer.asUint8List());
  for (final (isCopy, start, end) in runs) {
    out.add([isCopy ? 1 : 0]);
    final off = ByteData(8)..setUint64(0, start);
    out.add(off.buffer.asUint8List());
    final len = ByteData(4)..setUint32(0, end - start);
    out.add(len.buffer.asUint8List());
    if (isCopy) {
      final baseOff = ByteData(8)..setUint64(0, start);
      out.add(baseOff.buffer.asUint8List());
    } else {
      out.add(target.sublist(start, end));
    }
  }
  return out.takeBytes();
}

/// Applies a v1 or v2 [delta] to [base] and returns the
/// patched bytes, or null when the delta is malformed,
/// its chunks are out of order / overlapping / out of
/// range, a copy source leaves the base, or the patched
/// bytes do not hash to the delta's own SHA-256. A null
/// here is the updater's "fall back to the full
/// download" signal — never an installable file.
///
/// Build 2184 (adversarial M-a): the header's declared
/// `total` is bounded BEFORE the patched buffer is
/// allocated. When [expectedSize] is given (the feed's
/// APK size, > 0) `total` must equal it exactly;
/// otherwise `total` must not exceed
/// [emberDeltaMaxPatchedBytes]. A huge, zero, or
/// sign-wrapped total is a clean null, never an
/// allocation attempt.
Uint8List? applyEmberDelta(
  Uint8List base,
  Uint8List delta, {
  int? expectedSize,
}) {
  try {
    if (delta.length < 8 + 8 + 32 + 4) return null;
    final magic = String.fromCharCodes(delta.sublist(0, 8));
    if (magic != 'EMBERDL1' && magic != 'EMBERDL2') return null;
    final v2 = magic == 'EMBERDL2';
    final view = ByteData.sublistView(delta);
    final total = view.getUint64(8);
    // M-a: bound the declared size before allocating.
    // getUint64 wraps values >= 2^63 negative, so the
    // <= 0 check also refuses those.
    if (total <= 0 || total > emberDeltaMaxPatchedBytes) return null;
    if (expectedSize != null && expectedSize > 0 && total != expectedSize) {
      return null;
    }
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
      var kind = 0; // literal; v1 chunks are always literal
      if (v2) {
        if (pos + 13 > delta.length) return null;
        kind = delta[pos];
        pos += 1;
        if (kind != 0 && kind != 1) return null;
      } else if (pos + 12 > delta.length) {
        return null;
      }
      final offset = view.getUint64(pos);
      final length = view.getUint32(pos + 8);
      pos += 12;
      if (offset > total || length > total - offset) return null;
      if (offset <= prevEnd && c > 0) return null; // overlap / unordered
      prevEnd = (offset + length).toInt() - 1;
      if (kind == 1) {
        if (pos + 8 > delta.length) return null;
        final baseOffset = view.getUint64(pos);
        pos += 8;
        if (baseOffset > base.length || length > base.length - baseOffset) {
          return null;
        }
        patched.setRange(
          offset.toInt(),
          (offset + length).toInt(),
          base.sublist(baseOffset.toInt(), (baseOffset + length).toInt()),
        );
      } else {
        if (pos + length > delta.length) return null;
        patched.setRange(
          offset.toInt(),
          (offset + length).toInt(),
          delta.sublist(pos, pos + length),
        );
        pos += length;
      }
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
