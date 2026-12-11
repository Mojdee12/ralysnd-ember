// Build 2184 — M-1 (delta CI publisher) + Low 1
// (updates/ eviction) from the 2183 strict analysis.
//
// Pinned here: the EMBERDL2 copy-chunk format the CI
// publisher (scripts/make-ember-delta.py) emits — a
// segment copied from a SHIFTED offset in the base, the
// shape that makes real APK deltas small (2182 -> 2183
// measured 20,780,440 bytes, 8.4% of the APK, patched
// SHA-256 exact) — v1 deltas still applying, malformed
// copy chunks failing closed, and pruneUpdateApks
// bounding updates/ without ever touching the install
// candidate, the current build's APK, or a .part.
// Adversarial round: M-a (declared total bounded
// before allocation, expectedSize exact) and L-a
// (protected files count inside the newest-2 bound,
// exact bound = max(2, protected present); unknown
// current build skips pruning) are pinned below.
// A published .delta asset and a device install remain
// UNTESTED until the 2184 release ships one.

import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/ui/ember/ember_updater.dart';
import 'package:firefox_vpn/xray/delta_update.dart';
import 'package:firefox_vpn/xray/sha256.dart';

List<int> _sha256Bytes(List<int> bytes) {
  final hex = (Sha256()..add(bytes)).hex();
  return [
    for (var i = 0; i < hex.length; i += 2)
      int.parse(hex.substring(i, i + 2), radix: 16),
  ];
}

/// Hand-builds a delta in the exact wire shape
/// scripts/make-ember-delta.py emits, so this test is the
/// Dart half of the cross-tool contract CI self-verifies.
Uint8List _delta({
  required bool v2,
  required Uint8List target,
  required List<(int kind, int offset, List<int> payload)> chunks,
}) {
  final out = BytesBuilder(copy: false);
  out.add((v2 ? 'EMBERDL2' : 'EMBERDL1').codeUnits);
  out.add((ByteData(8)..setUint64(0, target.length)).buffer.asUint8List());
  out.add(_sha256Bytes(target));
  out.add((ByteData(4)..setUint32(0, chunks.length)).buffer.asUint8List());
  for (final (kind, offset, payload) in chunks) {
    if (v2) out.add([kind]);
    out.add((ByteData(8)..setUint64(0, offset)).buffer.asUint8List());
    final length = kind == 1
        ? (payload[0] << 24) |
              (payload[1] << 16) |
              (payload[2] << 8) |
              payload[3]
        : payload.length;
    out.add((ByteData(4)..setUint32(0, length)).buffer.asUint8List());
    out.add(kind == 1 ? payload.sublist(4) : payload);
  }
  return out.takeBytes();
}

/// Copy-chunk payload: u32 length + u64 baseOffset, the
/// test builder's packing (the wire length field is
/// derived from it).
List<int> _copy(int length, int baseOffset) => [
  ...((ByteData(4)..setUint32(0, length)).buffer.asUint8List()),
  ...((ByteData(8)..setUint64(0, baseOffset)).buffer.asUint8List()),
];

void main() {
  group('build 2184 M-1 — EMBERDL2 copy chunks', () {
    test('a segment copied from a shifted base offset applies', () {
      // The zip-entry case: the identical segment sits at
      // offset 100 in the base and offset 5000 in the
      // target, with new literal bytes around it.
      final segment = List<int>.generate(3000, (i) => (i * 7) % 251);
      final base = Uint8List(4000)..setAll(100, segment);
      final target = Uint8List(9000)
        ..fillRange(0, 5000, 0x41)
        ..setAll(5000, segment)
        ..fillRange(8000, 9000, 0x42);
      final delta = _delta(
        v2: true,
        target: target,
        chunks: [
          (0, 0, target.sublist(0, 5000)),
          (1, 5000, _copy(3000, 100)),
          (0, 8000, target.sublist(8000)),
        ],
      );
      expect(applyEmberDelta(base, delta), target);
      // The same delta against a base without the segment
      // fails the hash — never an installable file.
      expect(applyEmberDelta(Uint8List(4000), delta), isNull);
    });

    test('malformed copy chunks fail closed', () {
      final base = Uint8List.fromList(List<int>.filled(100, 7));
      final target = Uint8List.fromList(List<int>.filled(100, 7));
      // Copy source past the end of the base.
      expect(
        applyEmberDelta(
          base,
          _delta(v2: true, target: target, chunks: [(1, 0, _copy(100, 50))]),
        ),
        isNull,
      );
      // Unknown chunk kind.
      final badKind = _delta(
        v2: true,
        target: target,
        chunks: [(0, 0, target)],
      );
      badKind[52] = 9;
      expect(applyEmberDelta(base, badKind), isNull);
      // Overlapping chunks.
      expect(
        applyEmberDelta(
          base,
          _delta(
            v2: true,
            target: target,
            chunks: [(1, 0, _copy(60, 0)), (1, 30, _copy(60, 0))],
          ),
        ),
        isNull,
      );
    });

    test('M-a: a huge declared total is a clean null, '
        'bounded before allocation', () {
      final base = Uint8List.fromList(List<int>.filled(100, 7));
      // Header-only deltas claiming absurd patched sizes:
      // past the 512 MiB ceiling, multi-GB, and the
      // sign-wrapped 2^64-1. Each must refuse cleanly
      // (null) instead of attempting the allocation.
      Uint8List headerWithTotal(int total) {
        final out = BytesBuilder(copy: false);
        out.add('EMBERDL2'.codeUnits);
        out.add((ByteData(8)..setUint64(0, total)).buffer.asUint8List());
        out.add(List<int>.filled(32, 0));
        out.add((ByteData(4)..setUint32(0, 0)).buffer.asUint8List());
        return out.takeBytes();
      }

      expect(
        applyEmberDelta(base, headerWithTotal(emberDeltaMaxPatchedBytes + 1)),
        isNull,
      );
      expect(
        applyEmberDelta(base, headerWithTotal(8 * 1024 * 1024 * 1024)),
        isNull,
      );
      expect(applyEmberDelta(base, headerWithTotal(-1)), isNull);
      expect(applyEmberDelta(base, headerWithTotal(0)), isNull);
      // The ceiling is the updater's download ceiling.
      expect(emberDeltaMaxPatchedBytes, emberUpdateApkMaxBytes);
      expect(emberDeltaMaxPatchedBytes, 512 * 1024 * 1024);
    });

    test('M-a: expectedSize bounds total exactly', () {
      final base = Uint8List.fromList(List<int>.generate(9000, (i) => i % 113));
      final target = Uint8List.fromList(base)..[500] = 42;
      final delta = buildEmberDelta(base, target);
      expect(applyEmberDelta(base, delta, expectedSize: target.length), target);
      // A feed size the delta does not declare refuses
      // before allocation, even though the delta itself
      // is well-formed.
      expect(
        applyEmberDelta(base, delta, expectedSize: target.length + 1),
        isNull,
      );
      expect(applyEmberDelta(base, delta, expectedSize: 1), isNull);
      // No/zero expected size falls back to the ceiling.
      expect(applyEmberDelta(base, delta, expectedSize: 0), target);
      expect(applyEmberDelta(base, delta), target);
    });

    test('v1 deltas still apply; the builder now emits v2', () {
      final base = Uint8List.fromList(List<int>.generate(9000, (i) => i % 113));
      final target = Uint8List.fromList(base)..[500] = 42;
      final v1 = _delta(
        v2: false,
        target: target,
        chunks: [(0, 0, target.sublist(0, 4096))],
      );
      expect(applyEmberDelta(base, v1), target);
      final built = buildEmberDelta(base, target);
      expect(String.fromCharCodes(built.sublist(0, 8)), 'EMBERDL2');
      expect(applyEmberDelta(base, built), target);
    });
  });

  group('build 2184 Low 1 — updates/ eviction', () {
    late Directory dir;

    setUp(() async {
      dir = await Directory.systemTemp.createTemp('ember-updates-');
    });
    tearDown(() async {
      await dir.delete(recursive: true);
    });

    Future<File> apk(String name) async {
      final f = File('${dir.path}${Platform.pathSeparator}$name');
      await f.writeAsBytes([1, 2, 3]);
      return f;
    }

    Future<Set<String>> names() async => {
      await for (final e in dir.list()) e.uri.pathSegments.last,
    };

    test('prunes to the newest 2 by build, sparing .part', () async {
      for (final b in [2178, 2180, 2182, 2183]) {
        await apk('RalysndEmber2-v$b.apk');
      }
      await apk('RalysndEmber2-v2184.apk.part');
      await apk('unrelated.txt');
      final deleted = await pruneUpdateApks(dir);
      expect(deleted, 2);
      expect(await names(), {
        'RalysndEmber2-v2183.apk',
        'RalysndEmber2-v2182.apk',
        'RalysndEmber2-v2184.apk.part',
        'unrelated.txt',
      });
    });

    test('candidate and current build survive past the bound', () async {
      final candidate = await apk('RalysndEmber2-v2184.apk');
      await apk('RalysndEmber2-v2183.apk'); // current build / delta base
      await apk('RalysndEmber2-v2182.apk');
      await apk('RalysndEmber2-v2181.apk');
      final deleted = await pruneUpdateApks(
        dir,
        keepPaths: {candidate.path},
        keepBuilds: {2183},
      );
      expect(deleted, 2);
      expect(await names(), {
        'RalysndEmber2-v2184.apk',
        'RalysndEmber2-v2183.apk',
      });
    });

    test('L-a: a protected OLD build counts inside the '
        'newest-2 bound', () async {
      // Current build 2181 is the oldest file present.
      // Honest bound: 2181 (protected) + newest other
      // (2184) = 2 total. The first 2184 shape kept
      // 2184 + 2183 + 2181 = 3.
      for (final b in [2184, 2183, 2182, 2181]) {
        await apk('RalysndEmber2-v$b.apk');
      }
      final deleted = await pruneUpdateApks(dir, currentBuild: 2181);
      expect(deleted, 2);
      expect(await names(), {
        'RalysndEmber2-v2184.apk',
        'RalysndEmber2-v2181.apk',
      });
    });

    test('L-a: protected files exceeding the bound set '
        'the exact total', () async {
      // Three protected files, keepNewest 2: the bound
      // is exactly the protected count (3), the newest
      // unprotected file is NOT kept on top, and no
      // protected file is deleted to meet 2.
      final p1 = await apk('RalysndEmber2-v2184.apk');
      final p2 = await apk('RalysndEmber2-v2183.apk');
      final p3 = await apk('RalysndEmber2-v2181.apk');
      await apk('RalysndEmber2-v2182.apk'); // unprotected
      final deleted = await pruneUpdateApks(
        dir,
        keepPaths: {p1.path, p2.path, p3.path},
      );
      expect(deleted, 1);
      expect(await names(), {
        'RalysndEmber2-v2184.apk',
        'RalysndEmber2-v2183.apk',
        'RalysndEmber2-v2181.apk',
      });
    });

    test('L-a: unknown current build skips pruning '
        'entirely', () async {
      for (final b in [2184, 2183, 2182, 2181]) {
        await apk('RalysndEmber2-v$b.apk');
      }
      // Explicit null = current build unknown: nothing
      // is deleted, so the (unidentifiable) delta base /
      // rollback copy cannot be swept.
      expect(await pruneUpdateApks(dir, currentBuild: null), 0);
      expect((await names()).length, 4);
      // Stating the build prunes around it as above.
      expect(await pruneUpdateApks(dir, currentBuild: 2181), 2);
      expect(await names(), {
        'RalysndEmber2-v2184.apk',
        'RalysndEmber2-v2181.apk',
      });
    });

    test('unparseable tags and a missing dir are left alone', () async {
      await apk('RalysndEmber2-beta.apk');
      await apk('RalysndEmber2-v2183.apk');
      await apk('RalysndEmber2-v2182.apk');
      await apk('RalysndEmber2-v2181.apk');
      expect(await pruneUpdateApks(dir), 1);
      expect(await names(), contains('RalysndEmber2-beta.apk'));
      expect(await pruneUpdateApks(Directory('${dir.path}/nope')), 0);
    });
  });

  group('build 2184 re-review — delta picker from/to gate', () {
    Map<String, Object> asset(String name) => {
      'name': name,
      'browser_download_url':
          'https://github.com/Mojdee12/ralysnd-ember/releases/download/v2184/$name',
      'size': 10,
      'digest': 'sha256:bbbb',
    };

    test('parseEmberDeltaAssetName reads the declared builds', () {
      expect(
        parseEmberDeltaAssetName('RalysndEmber2-v2183-to-v2184.delta'),
        (from: 2183, to: 2184),
      );
      expect(
        parseEmberDeltaAssetName('RalysndEmber2-2183-to-2184.delta'),
        (from: 2183, to: 2184),
      );
      for (final bad in [
        'RalysndEmber2.delta',
        'RalysndEmber2-v2184.delta',
        'RalysndEmber2-v2184-to-v2184.delta',
        'RalysndEmber2-v2185-to-v2184.delta',
        'RalysndEmber2-vx-to-v2184.delta',
        'Other-v2183-to-v2184.delta',
        'RalysndEmber2-v2183-to-v2184.apk',
      ]) {
        expect(parseEmberDeltaAssetName(bad), isNull, reason: bad);
        expect(isEmberDeltaAssetName(bad), isFalse, reason: bad);
      }
    });

    test('a delta from another base is skipped, not picked', () {
      final assets = [asset('RalysndEmber2-v2182-to-v2184.delta')];
      expect(pickEmberDeltaAsset(assets, currentBuild: 2183), isNull);
      expect(
        pickEmberDeltaAsset(assets, currentBuild: 2182),
        isNotNull,
      );
      // Unknown current build: nothing can be shown to apply.
      expect(pickEmberDeltaAsset(assets, currentBuild: null), isNull);
    });

    test('a delta to another target is skipped when target known', () {
      final assets = [asset('RalysndEmber2-v2183-to-v2185.delta')];
      expect(
        pickEmberDeltaAsset(
          assets,
          currentBuild: 2183,
          targetBuild: 2184,
        ),
        isNull,
      );
      expect(
        pickEmberDeltaAsset(
          assets,
          currentBuild: 2183,
          targetBuild: 2185,
        ),
        isNotNull,
      );
    });

    test('parseLatestRelease drops a wrong-base delta, keeps APK', () {
      Map<String, Object> feed() => {
        'tag_name': 'v2184',
        'name': 'Build 2184',
        'body': '',
        'assets': [
          {
            'name': 'RalysndEmber2.apk',
            'browser_download_url':
                'https://github.com/Mojdee12/ralysnd-ember/releases/download/v2184/RalysndEmber2.apk',
            'size': 100,
            'digest': 'sha256:aaaa',
          },
          asset('RalysndEmber2-v2182-to-v2184.delta'),
        ],
      };
      final wrongBase = parseLatestRelease(feed(), currentBuild: 2183);
      expect(wrongBase, isNotNull);
      expect(wrongBase!.deltaUrl, isEmpty);
      expect(wrongBase.apkUrl, contains('.apk'));
      final rightBase = parseLatestRelease(feed(), currentBuild: 2182);
      expect(rightBase!.deltaUrl, contains('.delta'));
      // No current build stated: no delta carried.
      expect(parseLatestRelease(feed())!.deltaUrl, isEmpty);
    });
  });
}
