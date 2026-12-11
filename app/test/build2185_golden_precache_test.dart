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
//
// Build 2186 (L-2, build2185-strict-analysis.md): the
// first shape of this lock asserted string presence only
// in 12 of 13 files — deleting a wait call while the
// helper stayed defined still passed. The lock now pins
// exact per-file call-site counts (direct
// _waitForImagesDecoded calls, _settle calls, golden
// sites), so removing any single wait/settle call fails
// here. Counts measured on the 2185 tree; a deliberate
// capture change updates the table in the same commit.
// Review R-2 hardening: counts run on comment-stripped
// source (a wait moved into a comment no longer counts)
// and the file set is closed — any test file mentioning
// matchesGoldenFile outside the table fails the lock.
// Build 2187 (C-1, build2186-strict-analysis.md): the
// closed-set scan is recursive (flutter test discovers
// test/goldens/foo_test.dart too — a non-recursive scan
// left that shape invisible) and counts are needle-leading
// lines only, so a wait moved into a trailing comment
// (`foo(); // await _waitForImagesDecoded(tester);`) no
// longer counts. Negative controls below prove both.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _src(String rel) => File(rel).readAsStringSync();

/// Source with comment lines removed (build 2186 review
/// R-2): substring counts must not survive moving a wait
/// call into a `//` comment. Line comments and block
/// comments are stripped; string literals in these files
/// carry no comment markers at line start.
String _codeOf(String src) {
  final stripped = src.replaceAll(RegExp(r'/\*[\s\S]*?\*/'), '');
  return stripped
      .split('\n')
      .where((line) => !line.trimLeft().startsWith('//'))
      .join('\n');
}

String _code(String rel) => _codeOf(_src(rel));

/// Lines whose trimmed content STARTS with [needle] (build
/// 2187 C-1): every real call site in the golden files is
/// needle-leading, so a needle surviving only inside a
/// trailing comment never counts. (A needle-leading line
/// inside a multiline string or nested block comment could
/// still fake a count — no golden file has either shape;
/// the exact-count table keeps the residual visible.)
int _leadingCount(String src, String needle) => src
    .split('\n')
    .where((line) => line.trimLeft().startsWith(needle))
    .length;

/// Every .dart file under [root] (RECURSIVE — build 2187
/// C-1) whose comment-stripped source mentions
/// matchesGoldenFile, as normalised `test/…`-shape paths.
Set<String> _goldenFilesUnder(Directory root) {
  final rootPath = root.path.replaceAll(RegExp(r'[/\\]+$'), '');
  final rootName = rootPath.replaceAll('\\', '/').split('/').last;
  return root
      .listSync(recursive: true)
      .whereType<File>()
      .where((f) => f.path.endsWith('.dart'))
      .where((f) => _codeOf(f.readAsStringSync()).contains('matchesGoldenFile'))
      .map(
        (f) =>
            '$rootName/${f.path.substring(rootPath.length + 1)}'
                .replaceAll('\\', '/'),
      )
      .toSet();
}

void main() {
  group('F-1/L-2 — every golden capture waits for the map decode', () {
    // file -> (golden sites, _waitForImagesDecoded calls,
    // _settle calls). The wait count includes the one
    // inside _settle where the file defines it; files
    // without _settle wait directly in their pump helper.
    const expected = <String, (int, int, int)>{
      'test/screenshots_test.dart': (7, 3, 6),
      'test/batch2_render_test.dart': (2, 1, 2),
      'test/batch3_render_test.dart': (3, 1, 3),
      'test/batch4_render_test.dart': (4, 1, 4),
      'test/batch5_render_test.dart': (7, 1, 7),
      'test/batch5_regionhop_test.dart': (1, 1, 0),
      'test/build2121_test.dart': (2, 1, 0),
      'test/build2148_renders_test.dart': (8, 4, 2),
      'test/build2149_renders_test.dart': (11, 2, 9),
      'test/build2150_renders_test.dart': (14, 3, 11),
      'test/home_r1_render_test.dart': (2, 1, 0),
      'test/home_r2_render_test.dart': (2, 1, 0),
      'test/home_r3_render_test.dart': (2, 1, 0),
    };

    test('all 13 golden files precache the tree providers', () {
      for (final file in expected.keys) {
        final src = _code(file);
        expect(
          _leadingCount(src, 'precacheImage(entry.key, entry.value)'),
          1,
          reason: '$file must wait for the backdrop decode',
        );
        expect(
          _leadingCount(
            src,
            'for (final element in find.byType(Image).evaluate())',
          ),
          1,
          reason: '$file must precache the providers in the tree',
        );
        // The helper is defined exactly once per file.
        expect(
          _leadingCount(src, 'Future<void> _waitForImagesDecoded('),
          1,
          reason: '$file defines the wait helper once',
        );
      }
    });

    test('per-file call sites: deleting any wait fails', () {
      for (final entry in expected.entries) {
        final src = _code(entry.key);
        final (goldens, waits, settles) = entry.value;
        expect(
          _leadingCount(src, 'matchesGoldenFile'),
          goldens,
          reason: '${entry.key} golden sites',
        );
        expect(
          _leadingCount(src, 'await _waitForImagesDecoded(tester);'),
          waits,
          reason:
              '${entry.key} _waitForImagesDecoded call sites — '
              'a deleted wait call must fail this lock',
        );
        expect(
          _leadingCount(src, 'await _settle(tester);'),
          settles,
          reason:
              '${entry.key} _settle call sites — '
              'a deleted settle call must fail this lock',
        );
        // Where _settle exists, its body performs the wait:
        // the settle definition is immediately followed by
        // a wait call inside it.
        if (settles > 0) {
          final defAt = src.indexOf('Future<void> _settle(');
          expect(defAt, greaterThanOrEqualTo(0), reason: entry.key);
          final body = src.substring(defAt, defAt + 400);
          expect(
            _leadingCount(body, 'await _waitForImagesDecoded(tester);'),
            greaterThanOrEqualTo(1),
            reason: '${entry.key} _settle must wait for decode',
          );
        }
      }
    });

    test('closed set: no golden file outside the table', () {
      // Build 2186 review R-2: a future 14th golden file
      // without the precache wait must not be invisible.
      // Every test file mentioning matchesGoldenFile is
      // either in the table or this lock itself. Build 2187
      // C-1: the scan is recursive, matching flutter test's
      // own discovery.
      final found = _goldenFilesUnder(Directory('test'));
      expect(found, {
        ...expected.keys,
        'test/build2185_golden_precache_test.dart',
      });
    });

    test('C-1 negative controls: subdir + trailing comment', () {
      // A golden file in a subdirectory must be SEEN by the
      // scan (and would therefore fail the closed set).
      final tmp = Directory.systemTemp.createTempSync('ember2187');
      addTearDown(() => tmp.deleteSync(recursive: true));
      final sub = Directory('${tmp.path}/test/goldens')
        ..createSync(recursive: true);
      File('${sub.path}/foo_test.dart').writeAsStringSync(
        "void main() { expect(x, matchesGoldenFile('a.png')); }",
      );
      File('${tmp.path}/test/top_test.dart')
          .writeAsStringSync('void main() {}');
      expect(_goldenFilesUnder(Directory('${tmp.path}/test')), {
        'test/goldens/foo_test.dart',
      });

      // A wait surviving only in a trailing comment, a
      // whole-line comment, or a block comment never counts;
      // the one real needle-leading call does.
      const sample = '''
    await _waitForImagesDecoded(tester);
    foo(); // await _waitForImagesDecoded(tester);
    // await _waitForImagesDecoded(tester);
    /* await _waitForImagesDecoded(tester); */
''';
      expect(
        _leadingCount(
          _codeOf(sample),
          'await _waitForImagesDecoded(tester);',
        ),
        1,
      );
    });

    test('screenshots_test no longer settles on a fixed delay', () {
      final src = _src('test/screenshots_test.dart');
      expect(src.contains('milliseconds: 600'), isFalse);
    });
  });
}
