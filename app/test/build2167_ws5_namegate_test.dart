// Build 2167 (WS5): the owner's name must not appear anywhere
// in the app surface. Greps the app source trees (lib, Android
// resources/manifest, assets) for 'Rayan Vakili', the Persian
// spelling, and bare 'Vakili', and fails on any hit. Build
// artifacts (.dart_tool, build/) are not source and are skipped.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('WS5 name gate: no owner name in the app surface', () {
    const patterns = ['Rayan Vakili', 'رایان وکیلی', 'Vakili'];
    const roots = ['lib', 'android/app/src/main', 'assets'];
    const exts = {'.dart', '.arb', '.json', '.xml', '.yaml', '.yml', '.txt'};
    final hits = <String>[];
    for (final root in roots) {
      final dir = Directory(root);
      if (!dir.existsSync()) continue;
      for (final entity in dir.listSync(recursive: true)) {
        if (entity is! File) continue;
        final path = entity.path;
        if (path.contains('.dart_tool') || path.contains('/build/')) {
          continue;
        }
        final dot = path.lastIndexOf('.');
        if (dot < 0 || !exts.contains(path.substring(dot))) continue;
        final content = entity.readAsStringSync();
        for (final p in patterns) {
          if (content.contains(p)) hits.add('$path contains "$p"');
        }
      }
    }
    expect(hits, isEmpty, reason: 'WS5 name gate failed: $hits');
  });
}
