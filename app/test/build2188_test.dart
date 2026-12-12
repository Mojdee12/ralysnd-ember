// Build 2188 — strict-analysis A-1 (credential retention in
// the delay-test path, privacy law): measureDelayEx /
// endurance / speedTest / speedTestUp wrote the full
// profile-credential test config to
// filesDir/xray/test/config-<port>.json and never deleted
// it (up to 91 rotating files, indefinite retention; a
// 16-wide ping wave leaves up to 16). validateConfig left
// validate.json the same way. The sandbox/service/dns/stun
// siblings already deleted theirs — house intent.
//
// Fix locked here (source shape, beside the 2187 R-2 lock):
// startInstance writes a UNIQUE per-invocation file
// (config-$port-<nanoTime>.json, so a delete can never race
// a same-port successor after rotation wrap), returns it
// with the process, deletes it on its own failure paths,
// and EVERY caller deletes it in finally after kill().
// validateConfig uses a unique validate-<nanoTime>.json
// deleted in its finally. A one-time sweep at main-process
// birth clears stale config-*.json + validate*.json left
// by earlier builds on the owner's phone.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _src(String rel) => File(rel).readAsStringSync();

const _testerPath =
    'android/app/src/main/kotlin/com/ralysnd/ember/XrayTester.kt';
const _appPath =
    'android/app/src/main/kotlin/com/ralysnd/ember/EmberApplication.kt';

/// The body of the Kotlin function whose signature starts
/// at [marker], up to the next top-level `fun ` at the
/// same indent (good enough for shape locks in this file:
/// members are 4-space indented).
String _fnBody(String src, String marker) {
  final at = src.indexOf(marker);
  expect(at, greaterThanOrEqualTo(0), reason: 'missing $marker');
  final next = src.indexOf('\n    fun ', at + marker.length);
  final nextPrivate = src.indexOf('\n    private fun ', at + marker.length);
  var end = src.length;
  if (next > at) end = next;
  if (nextPrivate > at && nextPrivate < end) end = nextPrivate;
  // Review R-4: strip whole-line and trailing // comments
  // so commented-out code can never satisfy a shape lock.
  return src
      .substring(at, end)
      .split('\n')
      .map((line) {
        final c = line.indexOf('//');
        return c >= 0 ? line.substring(0, c) : line;
      })
      .join('\n');
}

void main() {
  group('build 2188 — A-1 test-config credential retention', () {
    test('pubspec is 2.2.0+2192', () {
      expect(_src('pubspec.yaml'), contains('version: 2.2.0+2192'));
    });

    test('startInstance: unique name, returns file, cleans failures', () {
      final tester = _src(_testerPath);
      final body = _fnBody(tester, 'private fun startInstance(');
      // Unique per-invocation name — never the bare rotating
      // config-$port.json a successor could inherit.
      expect(
        body.contains('uniqueTestConfigName("config-\$port")'),
        isTrue,
        reason: 'test config name must be unique per invocation',
      );
      // Review R-2: uniqueness rests on nanoTime AND a
      // monotonic counter, never nanoTime alone.
      final helper = _fnBody(tester, 'private fun uniqueTestConfigName(');
      expect(helper.contains('System.nanoTime()'), isTrue);
      expect(helper.contains('testConfigSeq.incrementAndGet()'), isTrue);
      expect(
        tester.contains(r'"config-$port.json"'),
        isFalse,
        reason: 'the bare rotating config name must be gone',
      );
      // The file travels back to the caller for deletion.
      expect(body.contains('TestInstance(proc, configFile)'), isTrue);
      // Its own failure paths (port never opened, exception)
      // delete the file before returning null.
      expect(
        'deleteQuietly(configFile)'.allMatches(body).length,
        greaterThanOrEqualTo(2),
        reason: 'startInstance failure paths must delete the config',
      );
    });

    test('every startInstance caller deletes its config in finally', () {
      final tester = _src(_testerPath);
      final callers = <String>[
        'fun measureDelayEx(',
        'fun endurance(',
        'fun sandboxTest(',
        'fun serviceCheck(',
        'fun dnsPingViaConfig(',
        'fun stunTestViaConfig(',
        'fun speedTest(',
        'fun speedTestUp(',
        // Build 2192: the Lab real-check throwaway core.
        'fun socksPathFetch(',
      ];
      // Exactly these 9 call sites (definition excluded; 2192 added socksPathFetch).
      expect(
        '= startInstance('.allMatches(tester).length,
        callers.length,
        reason: 'a new startInstance caller must join this lock',
      );
      for (final marker in callers) {
        final body = _fnBody(tester, marker);
        expect(
          body.contains('deleteQuietly(instance.configFile)'),
          isTrue,
          reason: '$marker must delete its test config',
        );
        // Deletion sits in a finally nested around the
        // kill (review R-3): even an Error from kill()
        // cannot skip the delete, and the kill still
        // lands first. Exact nested shape, whitespace-
        // normalised.
        final flat = body.replaceAll(RegExp(r'\s+'), ' ');
        expect(
          flat.contains(
            '} finally { try { kill(instance.proc) } finally { '
            'deleteQuietly(instance.configFile) } }',
          ),
          isTrue,
          reason: '$marker must kill-then-delete in nested finally',
        );
      }
    });

    test('validateConfig: unique name, deleted in finally', () {
      final tester = _src(_testerPath);
      final body = _fnBody(tester, 'fun validateConfig(');
      expect(
        body.contains('uniqueTestConfigName("validate")'),
        isTrue,
        reason: 'validate config name must be unique per invocation',
      );
      expect(tester.contains('"validate.json"'), isFalse,
          reason: 'the fixed validate.json name must be gone');
      final finallyAt = body.lastIndexOf('} finally {');
      expect(finallyAt, greaterThanOrEqualTo(0));
      expect(
        body.substring(finallyAt).contains('deleteQuietly(configFile)'),
        isTrue,
        reason: 'validateConfig must delete its config in finally',
      );
    });

    test('one-time stale sweep at main-process birth', () {
      final tester = _src(_testerPath);
      final body = _fnBody(tester, 'fun sweepStaleTestConfigs(');
      // Both stale families, matched by prefix+suffix so a
      // live log (test-<port>.log) or any other file in the
      // dir is never touched.
      // Exact matcher (review R-4): substring checks let a
      // || -> && mutation (matches nothing) pass.
      expect(
        body.contains(
          '(name.endsWith(".json") || name.endsWith(".tmp")) &&',
        ),
        isTrue,
        reason: 'sweep suffix arm must be json OR tmp',
      );
      expect(
        body.contains(
          '(name.startsWith("config-") || name.startsWith("validate"))',
        ),
        isTrue,
        reason: 'sweep prefix arm must be config- OR validate',
      );
      expect(
        body.contains('File(XrayVpnService.workDir(context), "test")'),
        isTrue,
        reason: 'sweep must target filesDir/xray/test exactly',
      );
      expect(body.contains('deleteQuietly('), isTrue);
      // Wired at birth, main process only (the :psiphon
      // process must never sweep under a live main-process
      // test), failure-proof like the reapOrphan sweeps.
      // Review R-4 residual: comment-strip the wiring
      // source too — a //-commented sweep line must not
      // satisfy the wiring assertions.
      final app = _src(_appPath)
          .split('\n')
          .map((line) {
            final c = line.indexOf('//');
            return c >= 0 ? line.substring(0, c) : line;
          })
          .join('\n');
      expect(
        app.contains('runCatching { XrayTester.sweepStaleTestConfigs(this) }'),
        isTrue,
        reason: 'sweep must run guarded at process birth',
      );
      final mainOnlyAt = app.indexOf('currentProcessName() == packageName');
      final sweepAt = app.indexOf('sweepStaleTestConfigs');
      expect(mainOnlyAt, greaterThanOrEqualTo(0));
      expect(sweepAt, greaterThan(mainOnlyAt),
          reason: 'sweep must sit inside the main-process block');
      // Review R-4: exactly one wiring site, and it sits
      // before the main block's last reap (SenpaiCore) ends
      // the block — a sweep moved below the closing brace
      // would land after currentProcessName()'s definition.
      expect('sweepStaleTestConfigs'.allMatches(app).length, 1);
      // Review R-4 residual: containment is the main
      // block's own close (block + onCreate braces before
      // the companion), not merely "before
      // currentProcessName" — a sweep moved just below
      // the block would run at EVERY process birth.
      final blockEnd = app.indexOf(
        '\n        }\n    }\n\n    companion object',
      );
      expect(blockEnd, greaterThan(mainOnlyAt));
      expect(
        sweepAt < blockEnd,
        isTrue,
        reason: 'sweep must stay inside the main-process block',
      );
    });

    test('deleteQuietly catches Throwable (2189 A-1L)', () {
      // The catch is the exact one-line fix review R-3
      // prescribed; the 2188 lock asserted the call sites
      // but never the catch itself, so mutating it to
      // Exception left the lock green (2188 strict A-1L).
      final body = _fnBody(_src(_testerPath), 'private fun deleteQuietly(');
      expect(
        body.contains('catch (e: Throwable)'),
        isTrue,
        reason: 'an Error from delete must not mask the test outcome',
      );
      expect(body.contains('catch (e: Exception)'), isFalse);
    });
  });
}
