// Build 2185 (F-1, build2184-strict-analysis.md) —
// regression lock for the golden-capture precache wait.
//
// The ui-subscriptions master was captured without the
// dotted-map backdrop: screenshots_test settled pump+300 ms
// with no image-decode wait, so a cold capture baked in a
// backdrop-less frame that then failed deterministically
// (39.65%) against warm-cache renders. Build 2184 (M-3)
// had fixed only batch4; the other 12 fixed-delay golden
// files carried the same race. Every golden file now waits
// on precacheImage for the very providers in the tree
// (batch4 shape, no timeout-and-continue) before capture.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _src(String rel) => File(rel).readAsStringSync();

void main() {
  group('F-1 — every golden capture waits for the map decode', () {
    const goldenFiles = [
      'test/screenshots_test.dart',
      'test/batch2_render_test.dart',
      'test/batch3_render_test.dart',
      'test/batch4_render_test.dart',
      'test/batch5_render_test.dart',
      'test/batch5_regionhop_test.dart',
      'test/build2121_test.dart',
      'test/build2148_renders_test.dart',
      'test/build2149_renders_test.dart',
      'test/build2150_renders_test.dart',
      'test/home_r1_render_test.dart',
      'test/home_r2_render_test.dart',
      'test/home_r3_render_test.dart',
    ];

    test('all 13 golden files precache the tree providers', () {
      for (final file in goldenFiles) {
        final src = _src(file);
        expect(
          src.contains('matchesGoldenFile'),
          isTrue,
          reason: '$file is a golden file',
        );
        expect(
          src.contains('precacheImage(entry.key, entry.value)'),
          isTrue,
          reason: '$file must wait for the backdrop decode',
        );
        expect(
          src.contains('find.byType(Image)'),
          isTrue,
          reason: '$file must precache the providers in the tree',
        );
      }
    });

    test('screenshots_test no longer settles on a fixed delay', () {
      final src = _src('test/screenshots_test.dart');
      expect(src.contains('milliseconds: 600'), isFalse);
      // Every capture goes through _settle or an explicit
      // _waitForImagesDecoded before its golden compare:
      // 7 captures, 6 _settle calls + 2 home waits.
      expect('_settle(tester)'.allMatches(src).length, 6);
      expect(
        'await _waitForImagesDecoded(tester);'.allMatches(src).length,
        greaterThanOrEqualTo(2),
      );
    });
  });
}
