// Build 2189 — strict-analysis P-1 (credential retention,
// privacy law): the gallery QR pick copies the picked image
// to cacheDir/qr-pick-<ts>.img (MainActivity) and nothing
// ever deleted it. The image is a profile share-link QR
// (full credentials) or a pairing code; one copy
// accumulated per pick until the OS purged the cache —
// the same indefinite-retention class as 2188's A-1.
//
// Fix locked here (source shape, beside the 2188 lock):
// decodeQrValuesFromImageFile (the single decode path for
// both callers, qr_pages + pairing) deletes the app's own
// qr-pick-*.img cache copy in its finally, after disposing
// the scanner; a failed copy in MainActivity deletes its
// partial file before rethrowing; and a one-time sweep at
// main-process birth clears qr-pick-*.img copies earlier
// builds left in cacheDir.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _src(String rel) => File(rel).readAsStringSync();

const _qrPagesPath = 'lib/ui/ember/qr_pages.dart';
const _pairingPath = 'lib/ui/ember/pairing.dart';
const _mainPath =
    'android/app/src/main/kotlin/com/ralysnd/ember/MainActivity.kt';
const _appPath =
    'android/app/src/main/kotlin/com/ralysnd/ember/EmberApplication.kt';

/// Strip /* */ block comments (incl. KDoc) and //
/// comments (whole-line and trailing) so commented-out
/// code can never satisfy a shape lock (2188 review R-4
/// precedent; block comments added by 2189 review L-2 —
/// the exact nested-finally string left in a /* */ block
/// satisfied every assertion).
String _code(String src) {
  // Nesting-aware (2189 review L-5): block comments nest
  // in Dart and Kotlin, so a non-greedy /*...*/ strip
  // leaves the tail of a nested comment live — the exact
  // pinned string inside /* disabled /* inner */ ... */
  // satisfied every assertion. Scan with a depth counter;
  // // comments are dropped in the same pass.
  final out = StringBuffer();
  var depth = 0;
  var i = 0;
  while (i < src.length) {
    if (depth > 0) {
      if (src.startsWith('/*', i)) {
        depth++;
        i += 2;
      } else if (src.startsWith('*/', i)) {
        depth--;
        i += 2;
      } else {
        if (src[i] == '\n') out.write('\n');
        i++;
      }
    } else if (src.startsWith('/*', i)) {
      depth = 1;
      i += 2;
    } else if (src.startsWith('//', i)) {
      while (i < src.length && src[i] != '\n') {
        i++;
      }
    } else {
      out.write(src[i]);
      i++;
    }
  }
  return out.toString();
}

String _flat(String src) => _code(src).replaceAll(RegExp(r'\s+'), ' ');

/// The Dart function whose signature starts at [marker],
/// up to the next top-level declaration.
String _dartFn(String src, String marker) {
  final at = src.indexOf(marker);
  expect(at, greaterThanOrEqualTo(0), reason: 'missing $marker');
  var end = src.length;
  for (final next in ['\nFuture<', '\nvoid ', '\nclass ']) {
    final n = src.indexOf(next, at + marker.length);
    if (n > at && n < end) end = n;
  }
  return src.substring(at, end);
}

void main() {
  group('build 2189 — P-1 qr-pick credential retention', () {
    test('pubspec is 2.2.0+2190', () {
      expect(_src('pubspec.yaml'), contains('version: 2.2.0+2190'));
    });

    test('decode finally deletes the qr-pick cache copy', () {
      final qr = _src(_qrPagesPath);
      final body = _dartFn(qr, 'Future<List<String>> '
          'decodeQrValuesFromImageFile(');
      // Head-anchored (2189 review L-7): an early return
      // between controller creation and try would never
      // enter the finally.
      expect(
        _flat(body).contains(
          'decodeQrValuesFromImageFile(String path) async { '
          'final controller = MobileScannerController(); try { '
          'final capture = await controller.analyzeImage(path);',
        ),
        isTrue,
        reason: 'decode must run straight from head into try',
      );
      // Nested finally: even a throwing dispose cannot skip
      // the delete, and the scanner is disposed first.
      expect(
        _flat(body).contains(
          '} finally { try { await controller.dispose(); } '
          'finally { await deleteQrPickCopy(path); } }',
        ),
        isTrue,
        reason: 'decode must dispose-then-delete in nested finally',
      );
      // The helper deletes ONLY the app's own cache copy
      // shape — never an arbitrary user path.
      final helper = _dartFn(qr, 'Future<void> deleteQrPickCopy(');
      final flatHelper = _flat(helper);
      // Exact guard line (2189 review L-1): substring
      // checks let a || -> && mutation pass, and that
      // guard deletes any qr-pick-* file of any
      // extension and any *.img anywhere.
      // Contiguous derivation→guard→delete sequence
      // (2189 review L-6): pinning the guard alone let a
      // constant name (guard always passes) or a bare
      // return between guard and try (delete dead) pass.
      expect(
        flatHelper.contains(
          'Future<void> deleteQrPickCopy(String path) async { '
          'final name = path.split(Platform.pathSeparator).last; '
          "if (!name.startsWith('qr-pick-') || "
          "!name.endsWith('.img')) return; "
          'try { await File(path).delete(); } catch (_) {',
        ),
        isTrue,
        reason: 'delete guard must be the exact qr-pick-*.img shape, '
            'derived from path, with the delete right behind it',
      );
      // Both callers route through this one decode path.
      expect('decodeQrValuesFromImageFile('.allMatches(_code(qr)).length, 2,
          reason: 'definition + qr_pages caller');
      expect(
        'decodeQrValuesFromImageFile('
            .allMatches(_code(_src(_pairingPath)))
            .length,
        1,
        reason: 'pairing caller',
      );
      // Neither caller strands the copy when the widget
      // unmounts between pick and decode (P-1 residual).
      // Full pick→null→unmount→decode chain (2189 review
      // L-7): a bare return anywhere in it strands the
      // copy with every shorter sequence still present.
      expect(
        _flat(qr).contains(
          'final path = await XrayPlatform.pickImageFile(); '
          'if (path == null) return; '
          'if (!mounted) { await deleteQrPickCopy(path); return; } '
          'final value = (await decodeQrValuesFromImageFile( '
          'path, )).firstOrNull;',
        ),
        isTrue,
        reason: 'qr_pages pick chain must reach decode or delete',
      );
      expect(
        _flat(_src(_pairingPath)).contains(
          'final path = await XrayPlatform.pickImageFile(); '
          'if (path == null) return; '
          'if (!mounted) { await deleteQrPickCopy(path); return; } '
          'final values = await decodeQrValuesFromImageFile(path);',
        ),
        isTrue,
        reason: 'pairing pick chain must reach decode or delete',
      );
    });

    test('failed pick copy deletes its partial file', () {
      final main = _src(_mainPath);
      final at = main.indexOf('qr-pick-');
      expect(at, greaterThanOrEqualTo(0));
      // Exactly one creation site for the cache copy.
      expect('qr-pick-'.allMatches(main).length, 1);
      final region = main.substring(
        (at - 100).clamp(0, main.length),
        (at + 900).clamp(0, main.length),
      );
      // One contiguous create→write→catch→return chain
      // (2189 review L-4/L-9): pinning creation and catch
      // as separate substrings let the copy target or the
      // returned path switch to a filesDir file the guard
      // and sweep never match.
      expect(
        _flat(region).contains(
          r'val file = java.io.File(cacheDir, '
          r'"qr-pick-${System.nanoTime()}.img") try { '
          'contentResolver.openInputStream(uri)?.use { input -> '
          'file.outputStream().use { output -> input.copyTo(output) } '
          '} ?: throw IllegalStateException("unreadable") '
          '} catch (e: Throwable) { runCatching { file.delete() } '
          'throw e } file.absolutePath',
        ),
        isTrue,
        reason: 'created qr-pick file must be the file written, '
            'deleted on failure, and returned',
      );
    });

    test('one-time qr-pick sweep at main-process birth', () {
      final app = _code(_src(_appPath));
      final defAt = app.indexOf('fun sweepStaleQrPicks(');
      expect(defAt, greaterThanOrEqualTo(0),
          reason: 'sweep function must exist');
      final body = app.substring(defAt, (defAt + 1200).clamp(0, app.length));
      expect(body.contains('context.cacheDir'), isTrue,
          reason: 'sweep must target cacheDir exactly');
      // Exact list→derive→match→delete sequence (2189
      // review L-2/L-3): pinning matcher and catch alone
      // let the delete line vanish, the name become a
      // constant (sweep deletes all of cacheDir) or the
      // absolute path (sweep inert), or an early return
      // kill the sweep — all with the lock green.
      expect(
        _flat(body).contains(
          'fun sweepStaleQrPicks(context: Context) { '
          'val files = context.cacheDir.listFiles() ?: return '
          'for (file in files) { val name = file.name '
          'if (name.startsWith("qr-pick-") && '
          'name.endsWith(".img")) { try { file.delete() } '
          'catch (e: Throwable) {',
        ),
        isTrue,
        reason: 'sweep must list, derive name, match '
            'qr-pick-*.img exactly, and delete',
      );
      // Wired guarded at birth, main process only (the
      // :psiphon birth must never sweep under a live main
      // pick), exactly one wiring site inside the block.
      expect(
        app.contains('runCatching { sweepStaleQrPicks(this) }'),
        isTrue,
        reason: 'sweep must run guarded at process birth',
      );
      // Adjacent to the 2188 sweep (2189 review L-7): a
      // return inserted before the wiring strands it.
      expect(
        _flat(app).contains(
          'runCatching { XrayTester.sweepStaleTestConfigs(this) } '
          'runCatching { sweepStaleQrPicks(this) }',
        ),
        isTrue,
        reason: 'qr-pick sweep must sit right after the 2188 sweep',
      );
      expect('sweepStaleQrPicks'.allMatches(app).length, 2,
          reason: 'definition + one wiring site');
      final mainOnlyAt = app.indexOf('currentProcessName() == packageName');
      final sweepAt = app.indexOf('runCatching { sweepStaleQrPicks(this) }');
      final blockEnd = app.indexOf(
        '\n        }\n    }\n\n    companion object',
      );
      expect(mainOnlyAt, greaterThanOrEqualTo(0));
      expect(blockEnd, greaterThan(mainOnlyAt));
      expect(sweepAt, greaterThan(mainOnlyAt),
          reason: 'sweep must sit inside the main-process block');
      expect(sweepAt < blockEnd, isTrue,
          reason: 'sweep must stay inside the main-process block');
      // Wiring reachability (2189 review L-10): adjacency
      // alone let a bare return before the 2188 sweep (or
      // anywhere earlier in the block) silently skip both
      // sweeps. The whole segment from the block head to
      // the wiring contains no return at baseline.
      expect(
        app.substring(mainOnlyAt, sweepAt).contains('return'),
        isFalse,
        reason: 'no return may precede the sweep wiring in '
            'the main-process block',
      );
      expect(
        _flat(app).contains(
          'if (currentProcessName() == packageName) {',
        ),
        isTrue,
        reason: 'main-process condition must be exact, '
            'no appended gate',
      );
    });
  });
}
