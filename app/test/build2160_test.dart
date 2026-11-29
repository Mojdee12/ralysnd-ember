import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/app_settings.dart';

// Build 2160 (scan-2159 finding F-A) regression lock.
//
// Up to 2159, AppSettings._decode read autostart and
// autoUpdate as `j[key] != false` — an ABSENT key meant
// ON. A settings document lacking those keys (an old or
// partial backup reaching load()) silently re-enabled
// autostart and the in-app updater against their 2159
// OFF defaults. These tests pin the corrected boundary:
// absent reads OFF, a stored explicit value is honoured.
void main() {
  late Directory dir;

  setUp(() => dir = Directory.systemTemp.createTempSync('build2160_'));
  tearDown(() => dir.deleteSync(recursive: true));

  Future<void> writeDoc(Map<String, Object?> doc) => File(
        '${dir.path}/app-settings.json',
      ).writeAsString(jsonEncode(doc));

  test('absent auto_update/autostart keys decode OFF (F-A lock)', () async {
    // A partial document: carries other keys, lacks both
    // flags entirely — the old/partial-backup shape.
    await writeDoc({'language': 'en', 'theme': 'dark'});
    final s = await AppSettings.load(dir.path);
    expect(s.autoUpdate, isFalse);
    expect(s.autostart, isFalse);
  });

  test('stored true for both flags is honoured', () async {
    await writeDoc({'auto_update': true, 'autostart': true});
    final s = await AppSettings.load(dir.path);
    expect(s.autoUpdate, isTrue);
    expect(s.autostart, isTrue);
  });

  test('stored false for both flags stays false', () async {
    await writeDoc({'auto_update': false, 'autostart': false});
    final s = await AppSettings.load(dir.path);
    expect(s.autoUpdate, isFalse);
    expect(s.autostart, isFalse);
  });

  test('explicit choices round-trip and both keys are always written',
      () async {
    final s = await AppSettings.load(dir.path);
    expect(s.autoUpdate, isFalse);
    expect(s.autostart, isFalse);
    s.update(autostart: true, autoUpdate: true);
    // update() saves in the background; wait until the
    // document on disk actually carries both keys (the
    // deterministic-wait pattern of app_settings_test).
    final file = File('${dir.path}/app-settings.json');
    final deadline = DateTime.now().add(const Duration(seconds: 5));
    Map<String, dynamic>? doc;
    while (DateTime.now().isBefore(deadline)) {
      try {
        doc = jsonDecode(await file.readAsString()) as Map<String, dynamic>;
        if (doc['autostart'] == true && doc['auto_update'] == true) break;
      } catch (_) {
        doc = null;
      }
      await Future<void>.delayed(const Duration(milliseconds: 25));
    }
    expect(doc, isNotNull);
    expect(doc!['autostart'], isTrue);
    expect(doc['auto_update'], isTrue);
    final again = await AppSettings.load(dir.path);
    expect(again.autostart, isTrue);
    expect(again.autoUpdate, isTrue);
  });
}
