import 'dart:convert';
import 'dart:io';

import 'package:firefox_vpn/app_settings.dart';
import 'package:firefox_vpn/core/android_core.dart';
import 'package:firefox_vpn/xray/config_builder.dart';
import 'package:firefox_vpn/xray/warp_args.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/exit_info.dart';
import 'package:firefox_vpn/xray/xray_models.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

// Build 2161 gates — the mobile feature queue build.
//
// Part 1 (audit fixes, security-audit-android-2026-12-01):
// - S-H1/S-M1/S-L1: backup_rules.xml + data_extraction_rules.xml
//   (both sections) now exclude urnetwork/, lantern/, crash.log
//   and crash.log.old — the post-2095 engines and the crash
//   traces no longer ride Google Auto Backup / D2D off the phone.
// - The pinning sweep: the Kotlin sources are scanned for every
//   filesDir child they create (File(filesDir, "…") literals,
//   SubprocessCore dirName arguments, DIR_NAME/FILE_NAME consts).
//   Every discovered entry must carry a disposition in the table
//   below — excluded in both rules files, partially excluded
//   with named members, or allowlisted with a written reason.
//   A future engine that adds a filesDir child without a
//   disposition fails this test: the exclusion list can never
//   silently lag an engine again (the S-H1 failure mode).
// - S-M3 disposition: already closed by build 2149 (PBKDF2
//   v2 record in app_lock.dart); pinned here so the record
//   cannot regress to the single-hash form, and the stale
//   app_settings.dart comment was corrected in this build.

String _read(String path) => File(path).readAsStringSync();

const _xmlDir = 'android/app/src/main/res/xml';
const _ktDir = 'android/app/src/main/kotlin/com/ralysnd/ember';

/// Every filesDir top-level entry the Kotlin services create,
/// and how the backup rules treat it. `dir` = whole-dir
/// exclusion required in both rules files (and both
/// data-extraction sections). `members` = the named paths
/// that must be excluded for a partially-covered dir.
/// `allow` = may ride a backup, with the reason recorded.
const _dispositions = <String, (String, List<String>)>{
  // Whole-dir exclusions (engine state, re-created on demand).
  'xray': ('dir', []),
  'singbox': ('dir', []),
  'mieru': ('dir', []),
  'urnetwork': ('dir', []), // S-H1
  'lantern': ('dir', []), // S-M1
  'psiphonbox': ('dir', []),
  'sudokubox': ('dir', []),
  'olcrtc': ('dir', []),
  // Build 2181 (F9): the L3 bridge's libbox work dir
  // (BridgeCore.kt creates filesDir/bridge/) — engine state,
  // re-created on demand.
  'bridge': ('dir', []),
  'dnscrypt': ('dir', []),
  'dnstt': ('dir', []),
  'wstunnel': ('dir', []),
  'zapret': ('dir', []),
  'senpai-resume': ('dir', []),
  'senpai-work': ('dir', []),
  'secrets': ('dir', []), // Keystore-sealed today; excluded anyway (2161)
  // Partially covered dirs: the secret members are excluded.
  'core': (
    'members',
    [
      'core/logs/',
      'core/routing/',
      'core/servers.json',
      'core/status.json',
      'core/local-api.token',
      'core/config.json',
      'core/accounts/',
      'core/app-settings.json',
    ],
  ),
  'openvpn': (
    'members',
    [
      'openvpn/state.json',
      // openvpn/vault/ rides a backup only as Android-Keystore
      // ciphertext (OpenVpnVault, AES under a Keystore key that
      // never leaves the device) — undecryptable off-device.
    ],
  ),
  'psiphon': ('members', ['psiphon/state.json']),
  // Files at the filesDir root.
  'crash.log': ('file', []), // S-L1
  'crash.log.old': ('file', []), // S-L1 (rotation sibling)
  // Build 2181 (F9): the L3 bridge service's published state —
  // live operational state (running/ready/trafficProven), a
  // restored copy would be stale, so it never rides a backup.
  'bridge_state.json': ('file', []),
  // EngineClaim's arbitration state (build 2161 sweep): the
  // claim file and its lock are live operational state — a
  // restored copy would be stale arbitration data, so both
  // are excluded outright. The scan also sees the lock's
  // name in interpolated form; that spelling is allowlisted
  // because the literal engine_claim.lock exclusion covers it.
  'engine_claim': ('file', []),
  'engine_claim.lock': ('file', []),
  '\$FILE_NAME.lock': ('allow', []),
  // Build 2190 (Lab self-connect fix, LC4-1): the DPI Lab
  // marker and the shared shade-stop sequence are files
  // (ConnectWidget LAB_MARKER_FILE / LAB_STOP_SEQ_FILE)
  // plus the sequence's lock file — live operational state
  // like engine_claim; a restored marker could gate the
  // widget/tile and a restored sequence is stale
  // arbitration data. Build 2191 (SA-5): the live files
  // moved to noBackupFilesDir (excluded from Auto Backup /
  // device transfer by construction — the tmp-orphan
  // wildcard excludes may be inert, Auto Backup `path`
  // has no wildcards), so the scan no longer discovers
  // them as filesDir children; these dispositions stay so
  // the XML excludes keep covering the legacy filesDir
  // copies until the first-access purge deletes them (and
  // any backup-restored copies after that). The scan sees
  // the lock's name in interpolated form; that spelling is
  // allowlisted because the literal lab_user_stop_seq.lock
  // exclusion covers it.
  'dpi_lab_running': ('file', []),
  'lab_user_stop_seq': ('file', []),
  'lab_user_stop_seq.lock': ('file', []),
  '\$LAB_STOP_SEQ_FILE.lock': ('allow', []),
  // UrVpnService's log file name const: the file itself lives
  // INSIDE the excluded urnetwork/ dir (File(dir, FILE_NAME)),
  // so the whole-dir exclusion covers it; the scan only sees
  // the bare const.
  'service.log': ('allow', []),
};

Set<String> _discoverFilesDirEntries() {
  final found = <String>{};
  final fileLiteral = RegExp(
    r'File\(\s*(?:context\.)?filesDir\s*,\s*"([^"]+)"',
  );
  final dirNameArg = RegExp(r'dirName\s*=\s*"([^"]+)"');
  final dirConst = RegExp(r'const val DIR_NAME\s*=\s*"([^"]+)"');
  final fileConst = RegExp(r'const val FILE_NAME\s*=\s*"([^"]+)"');
  for (final entity in Directory(_ktDir).listSync()) {
    if (entity is! File || !entity.path.endsWith('.kt')) continue;
    final src = entity.readAsStringSync();
    for (final re in [fileLiteral, dirNameArg, dirConst, fileConst]) {
      for (final m in re.allMatches(src)) {
        final first = m.group(1)!.split('/').first;
        if (first.isNotEmpty) found.add(first);
      }
    }
  }
  return found;
}

void main() {
  _checkpoint4Tests();
  group('2161 audit fixes — backup exclusions (S-H1/S-M1/S-L1)', () {
    test('the audit-named paths are excluded in backup_rules.xml', () {
      final xml = _read('$_xmlDir/backup_rules.xml');
      for (final path in [
        'urnetwork/',
        'lantern/',
        'crash.log',
        'crash.log.old',
      ]) {
        expect(
          xml.contains('<exclude domain="file" path="$path" />'),
          isTrue,
          reason: 'backup_rules.xml must exclude $path',
        );
      }
    });

    test(
      'the audit-named paths are excluded in both data-extraction sections',
      () {
        final xml = _read('$_xmlDir/data_extraction_rules.xml');
        for (final section in ['cloud-backup', 'device-transfer']) {
          final body = xml.substring(
            xml.indexOf('<$section>'),
            xml.indexOf('</$section>'),
          );
          for (final path in [
            'urnetwork/',
            'lantern/',
            'crash.log',
            'crash.log.old',
          ]) {
            expect(
              body.contains('<exclude domain="file" path="$path" />'),
              isTrue,
              reason: '<$section> must exclude $path',
            );
          }
        }
      },
    );

    test(
      'every filesDir entry the Kotlin services create has a disposition',
      () {
        final discovered = _discoverFilesDirEntries();
        // Sanity: the scan really sees the known engines (a scan
        // that finds nothing would silently pass the real check).
        expect(
          discovered,
          containsAll(['xray', 'core', 'urnetwork', 'lantern', 'crash.log']),
          reason: 'Kotlin scan sanity — discovered: $discovered',
        );
        for (final entry in discovered) {
          expect(
            _dispositions.containsKey(entry),
            isTrue,
            reason:
                'filesDir entry "$entry" is created by the Kotlin services '
                'but has NO backup disposition in build2161_test.dart — '
                'give it one (exclude it, name its excluded members, or '
                'allowlist it with a reason) and update the rules XMLs.',
          );
        }
      },
    );

    test('every disposition is honoured by both rules files', () {
      final backup = _read('$_xmlDir/backup_rules.xml');
      final extraction = _read('$_xmlDir/data_extraction_rules.xml');
      final sections = [
        for (final section in ['cloud-backup', 'device-transfer'])
          extraction.substring(
            extraction.indexOf('<$section>'),
            extraction.indexOf('</$section>'),
          ),
      ];
      void mustExclude(String xml, String path, String where) {
        expect(
          xml.contains('<exclude domain="file" path="$path" />'),
          isTrue,
          reason: '$where must exclude $path',
        );
      }

      _dispositions.forEach((entry, disp) {
        final (kind, members) = disp;
        final paths = switch (kind) {
          'dir' => ['$entry/'],
          'file' => [entry],
          'allow' => const <String>[],
          _ => members,
        };
        for (final path in paths) {
          mustExclude(backup, path, 'backup_rules.xml');
          for (var i = 0; i < sections.length; i++) {
            mustExclude(sections[i], path, 'data_extraction_rules section $i');
          }
        }
      });
    });

    // Build 2191 (SA-5, build2190-strict-analysis.md):
    // the Lab marker's SharedPreferences copy and the
    // AtomicFile temp orphans of the marker/sequence
    // files were missing from the backup excludes.
    // "ember_widget" also holds lock_enabled (the
    // app-lock marker the widget/QS/Resume gate on), so
    // the prefs file itself must NOT be excluded;
    // instead the marker copy is no longer written and
    // the keys 2190 left behind are removed. The tmp
    // orphans get excludes matching the AtomicFile
    // naming (<name>.<pid>.<tid>.tmp) in all three
    // sections. Those wildcard excludes are defence in
    // depth only — an Auto Backup exclude `path` does
    // not support wildcards, so they may be inert
    // on-platform; the closure is the move below: the
    // marker, sequence and lock live in
    // noBackupFilesDir (excluded from Auto Backup and
    // device transfer by construction, AtomicFile temps
    // beside them), and the legacy filesDir copies are
    // purged unread on first access.
    test('SA-5: tmp-orphan excludes in all three sections, '
        'prefs marker copy stopped and purged, lock marker '
        'untouched', () {
      final backup = _read('$_xmlDir/backup_rules.xml');
      final extraction = _read('$_xmlDir/data_extraction_rules.xml');
      final sections = <String, String>{
        'backup_rules.xml': backup,
        for (final section in ['cloud-backup', 'device-transfer'])
          'data_extraction_rules <$section>': extraction.substring(
            extraction.indexOf('<$section>'),
            extraction.indexOf('</$section>'),
          ),
      };
      for (final entry in sections.entries) {
        for (final path in [
          'dpi_lab_running.*.*.tmp',
          'lab_user_stop_seq.*.*.tmp',
        ]) {
          expect(
            entry.value.contains('<exclude domain="file" path="$path" />'),
            isTrue,
            reason: '${entry.key} must exclude $path',
          );
        }
        // The prefs file is NOT excluded: lock_enabled
        // rides with it deliberately.
        expect(
          entry.value.contains('ember_widget'),
          isFalse,
          reason: '${entry.key} must not exclude ember_widget',
        );
      }
      // The excludes match the AtomicFile temp naming,
      // and the temp is created BESIDE the target
      // (file.parentFile) — so moving the marker/sequence
      // to noBackupFilesDir moves their temps with them.
      final atomic = _read('$_ktDir/AtomicFile.kt')
          .replaceAll(RegExp(r'\s+'), ' ');
      expect(
        atomic,
        contains(
          r'val tmp = File( file.parentFile, '
          r'"${file.name}.${android.os.Process.myPid()}." + '
          r'"${Thread.currentThread().id}.tmp", )',
        ),
      );
      // The marker write: file authority, then the legacy
      // prefs keys removed — chained, head-anchored at
      // setDpiLabRunning. No put of either key survives
      // anywhere in the file.
      final widget = _read('$_ktDir/ConnectWidget.kt');
      final flat = widget.replaceAll(RegExp(r'\s+'), ' ');
      expect(
        flat,
        contains(
          'fun setDpiLabRunning( context: Context, '
          'on: Boolean, heartbeat: Boolean = false, ) { '
          '// Round 3: only the run-start set snapshots '
          '// the pre-marker session; a heartbeat set '
          '// refreshes freshness and must never '
          '// re-snapshot over the capture (a session '
          '// started mid-run would then read as '
          '// pre-marker). Clearing drops the capture '
          '// with the marker. '
          'if (on && !heartbeat) { '
          'labMarkerOnSinceAtSet = '
          'if (CoreService.on) CoreService.onSinceMs '
          'else 0L // Build 2191 (R2191-1 round 6): '
          'repair a // corrupt / exhausted stop '
          'sequence BEFORE // the marker lands — and '
          'therefore before // Dart\'s baseline '
          'snapshot, which is taken // after this set '
          'returns. Only with no // fresh marker up: '
          'a fresh marker means a // run may hold a '
          'baseline, and resetting // under it could '
          'hide an advance (or fake // one). This '
          'handler, the receivers and // the service '
          'commands are platform-thread // serialized, '
          'and a cross-process note // seeing no fresh '
          'marker stands down // without writing, so '
          'no advance can race // the repair. '
          'if (!dpiLabRunning(context)) { '
          'repairLabStopSeq(context) } '
          '} else if (!on) { '
          'labMarkerOnSinceAtSet = 0L // Round 6: the '
          'shell-start clear (no // fresh marker — a '
          'dead process\'s marker // is absent or '
          'stale by the time the // shell re-inits, '
          'and a fresh one is // cleared below and '
          'repaired at the next // run-start set '
          'instead) repairs too, so // a corrupt '
          'sequence is healed at launch, // not only '
          'at the next run. The run-end // clear finds '
          'its own marker still fresh // and never '
          'repairs under the baseline // that just '
          'ended. '
          'if (!dpiLabRunning(context)) { '
          'repairLabStopSeq(context) } } '
          'val now = System.currentTimeMillis() try { '
          'AtomicFile.writeText( labMarkerFile(context), '
          'if (on) now.toString() else "0", ) '
          '} catch (e: Exception) { '
          'Log.w(TAG, "writing the Lab marker failed", e) } '
          'context.getSharedPreferences( '
          '"ember_widget", Context.MODE_PRIVATE, ).edit() '
          '.remove("dpi_lab_running") '
          '.remove("dpi_lab_running_at") .apply() }',
        ),
      );
      expect(widget.contains('.putBoolean("dpi_lab_running"'), isFalse);
      expect(widget.contains('.putLong("dpi_lab_running_at"'), isFalse);
      // lock_enabled is still read here and written by
      // MainActivity's setWidgetLock — untouched by SA-5.
      expect(flat, contains('.getBoolean("lock_enabled", false)'));
      final main = _read('$_ktDir/MainActivity.kt')
          .replaceAll(RegExp(r'\s+'), ' ');
      expect(
        main,
        contains(
          'getSharedPreferences("ember_widget", MODE_PRIVATE) '
          '.edit().putBoolean("lock_enabled", on).apply()',
        ),
      );
      // SA-5 closure: marker, sequence and lock are
      // constructed in noBackupFilesDir — chained from
      // the name consts through all three helpers, each
      // purging the legacy filesDir copies before it
      // hands out the live file. Reverting any helper to
      // filesDir (the pre-2191 shape, whose tmp orphans
      // only the possibly-inert wildcard excludes cover)
      // breaks this chain.
      expect(
        flat,
        contains(
          'private const val LAB_MARKER_FILE = '
          '"dpi_lab_running" '
          'private const val LAB_STOP_SEQ_FILE = '
          '"lab_user_stop_seq" '
          'private fun labMarkerFile(context: Context): '
          'File { purgeLegacyLabFiles(context) '
          'return File(context.noBackupFilesDir, '
          'LAB_MARKER_FILE) } '
          'private fun labStopSeqFile(context: Context): '
          'File { purgeLegacyLabFiles(context) '
          'return File(context.noBackupFilesDir, '
          'LAB_STOP_SEQ_FILE) } '
          'private fun labStopSeqLockFile(context: '
          'Context): File { purgeLegacyLabFiles(context) '
          'return File( context.noBackupFilesDir, '
          '"\$LAB_STOP_SEQ_FILE.lock", ) }',
        ),
      );
      // Exactly those three noBackup constructions, and
      // exactly one filesDir root left in the file: the
      // legacy purge's. A fourth live file in either
      // dir, or a helper reverting to filesDir, moves a
      // count.
      expect('context.noBackupFilesDir'.allMatches(flat).length, 3);
      expect('context.filesDir'.allMatches(flat).length, 1);
      // The migration itself, chained head-anchored at
      // the once-per-process flag: legacy marker,
      // sequence, lock and tmp orphans are DELETED (never
      // read — no readText in the chain).
      // Build 2191 (R2191-2): File.delete() reports
      // failure by returning false, not by throwing, so
      // the flag is set ONLY when every legacy file is
      // proven absent after its delete attempt
      // (delete() true or !exists(), via the helper —
      // ignoring the delete return, the pre-fix shape,
      // breaks this chain), a failed listing on an
      // existing legacy dir leaves tmp orphans
      // unproven, and any shortfall leaves the flag
      // unset so the next access — and every later
      // process — retries. Every delete is attempted
      // even when an earlier one failed (accumulation,
      // no short-circuit).
      expect(
        flat,
        contains(
          '@Volatile private var legacyLabFilesPurged = '
          'false private val legacyLabPurgeMonitor = '
          'Any() private fun deleteLegacyLabFile(file: '
          'File): Boolean = file.delete() || '
          '!file.exists() private fun '
          'purgeLegacyLabFiles(context: Context) { '
          'if (legacyLabFilesPurged) return '
          'synchronized(legacyLabPurgeMonitor) { '
          'if (legacyLabFilesPurged) return try { '
          'val legacyDir = context.filesDir '
          'var allGone = true listOf( '
          'File(legacyDir, LAB_MARKER_FILE), '
          'File(legacyDir, LAB_STOP_SEQ_FILE), '
          'File(legacyDir, "\$LAB_STOP_SEQ_FILE.lock"), '
          ').forEach { f -> '
          'if (!deleteLegacyLabFile(f)) allGone = false } '
          'val legacyFiles = legacyDir.listFiles() '
          'if (legacyFiles == null) { '
          'if (legacyDir.exists()) allGone = false '
          '} else { legacyFiles.forEach { f -> '
          'if ((f.name.startsWith( "\$LAB_MARKER_FILE.", ) '
          '|| f.name.startsWith( "\$LAB_STOP_SEQ_FILE.", )) '
          '&& f.name.endsWith(".tmp") ) { '
          'if (!deleteLegacyLabFile(f)) { '
          'allGone = false } } } } '
          'if (allGone) legacyLabFilesPurged = true } '
          'catch (e: Exception) { Log.w(TAG, '
          '"purging legacy Lab files failed", e) } } }',
        ),
      );
      // Exact censuses: the flag is set at exactly one
      // site and only under the allGone guard; the
      // delete helper is defined once and called for
      // the named files and the tmp orphans; no bare
      // delete() call survives outside the helper
      // (the doc comment's two mentions aside).
      expect('legacyLabFilesPurged = true'.allMatches(flat).length, 1);
      expect(
        'if (allGone) legacyLabFilesPurged = true'.allMatches(flat).length,
        1,
      );
      expect('deleteLegacyLabFile('.allMatches(flat).length, 3);
      expect('allGone = false'.allMatches(flat).length, 3);
      // The lock's one call site takes the helper's file
      // (noBackupFilesDir by the chain above) inside the
      // in-process monitor, as before.
      expect(
        flat,
        contains(
          'synchronized(labStopSeqMonitor) { '
          'val lockFile = labStopSeqLockFile(context) '
          'java.io.RandomAccessFile(lockFile, "rw")',
        ),
      );
    });

    test('S-M3: the PIN verifier is the salted PBKDF2 v2 form (2149)', () {
      final lock = _read('lib/ui/ember/app_lock.dart');
      expect(lock.contains('PBKDF2KeyDerivator'), isTrue);
      expect(lock.contains('pinHashIterations = 10000'), isTrue);
      expect(lock.contains("'v2:\$pinHashIterations:"), isTrue);
      // The settings doc no longer describes the pre-2149 form.
      final settings = _read('lib/app_settings.dart');
      expect(settings.contains('only as its SHA-256 hex'), isFalse);
    });
  });

  group('2161 cheap cluster', () {
    test(
      'already-shipped items stay wired (refresh, last-updated, dedupe)',
      () {
        // PIN UPDATED by build 2165: per-subscription manual
        // refresh + the last-updated line moved with the
        // subscriptions to their own page's summary band —
        // the band's refresh reaches updateSubscription and
        // the band renders the updated-ago line.
        final servers = _read('lib/ui/ember/ember_accounts.dart');
        expect(servers.contains('onUpdate: () => _updateSub(sel)'), isTrue);
        // PIN UPDATED by build 2167 (WS4): _subUpdatedAgo gained
        // the localization handle its ago strings render
        // through — exact new call shape in ember_accounts.dart.
        expect(
          servers.contains(
            '_subUpdatedAgo(sub.lastUpdatedMs, AppLocalizations.of(context))',
          ),
          isTrue,
        );
        final controller = _read('lib/xray/xray_controller.dart');
        // Duplicate detection on import: dedupe + the reported
        // count (builds 2032/2101) is still the live path.
        expect(controller.contains('skippedDupes++'), isTrue);
        expect(
          controller.contains('duplicates were skipped (already in the list)'),
          isTrue,
        );
        // 2161: refresh journals its within-fetch duplicate count.
        expect(controller.contains('carried \$dupeCount duplicate'), isTrue);
      },
    );

    test('warm delay: settings default off + JSON round-trip', () {
      final s = XraySettings();
      expect(s.warmDelayTest, isFalse);
      s.warmDelayTest = true;
      final restored = XraySettings.fromJson(s.toJson());
      expect(restored.warmDelayTest, isTrue);
      // A pre-2161 store (no key) keeps the gate off.
      expect(XraySettings.fromJson(const {}).warmDelayTest, isFalse);
    });

    test('warm delay: Profile round-trips warmDelayMs, default -1', () {
      final p = Profile(id: 'a', protocol: Protocol.vless);
      expect(p.warmDelayMs, -1);
      p.warmDelayMs = 84;
      final restored = Profile.fromJson(p.toJson());
      expect(restored.warmDelayMs, 84);
    });

    test('warm delay: Kotlin returns the last round as warmMs', () {
      final kt = _read(
        'android/app/src/main/kotlin/com/ralysnd/ember/XrayTester.kt',
      );
      expect(kt.contains('var lastRoundMs = -1L'), isTrue);
      expect(kt.contains('"warmMs" to lastRoundMs'), isTrue);
      final controller = _read('lib/xray/xray_controller.dart');
      expect(
        controller.contains('settings.warmDelayTest && !bulk && ms >= 0'),
        isTrue,
      );
      // PIN UPDATED by build 2165: the warm caption rides
      // the shared row's meta line now.
      final servers = _read('lib/ui/ember/profile_row.dart');
      // PIN UPDATED by build 2167 (WS4): the warm caption is
      // localized — ARB key emberProfileRowWarmMs (en 'warm
      // {latDigits}ms'), fed latDigits(profile.warmDelayMs) at
      // its call site in profile_row.dart.
      expect(servers.contains('emberProfileRowWarmMs'), isTrue);
      expect(servers.contains('latDigits(profile.warmDelayMs)'), isTrue);
    });

    test('per-group export: text carries the group name + member links', () {
      final c = XrayController();
      final sub = Subscription(id: 's1', name: 'Panel A', url: 'https://x');
      c.subscriptions.add(sub);
      final p1 = Profile(
        id: 'p1',
        protocol: Protocol.vless,
        address: 'a.example.com',
        port: 443,
        uuidOrPassword: 'u-1',
      )..subscriptionId = 's1';
      final p2 = Profile(
        id: 'p2',
        protocol: Protocol.vless,
        address: 'b.example.com',
        port: 8443,
        uuidOrPassword: 'u-2',
      )..subscriptionId = 's1';
      final loose = Profile(
        id: 'p3',
        protocol: Protocol.vless,
        address: 'c.example.com',
        uuidOrPassword: 'u-3',
      );
      c.profiles.addAll([p1, p2, loose]);
      final text = c.subscriptionExportText(sub);
      expect(text.startsWith('# Panel A'), isTrue);
      expect(text.split('\n').length, 3, reason: text);
      expect(text.contains('a.example.com'), isTrue);
      expect(text.contains('b.example.com'), isTrue);
      expect(text.contains('c.example.com'), isFalse);
      // An empty group exports nothing (the UI says so instead).
      final empty = Subscription(id: 's2', name: 'Empty');
      expect(c.subscriptionExportText(empty), '');
      // The accounts-page menu item is wired to it.
      final accounts = _read('lib/ui/ember/ember_accounts.dart');
      expect(accounts.contains("value: 'export'"), isTrue);
      expect(accounts.contains('xray.subscriptionExportText(sub)'), isTrue);
    });

    test('camouflage icon: manifest aliases + channel + settings wiring', () {
      final manifest = _read('android/app/src/main/AndroidManifest.xml');
      expect(manifest.contains('android:name=".IconDefault"'), isTrue);
      expect(manifest.contains('android:name=".IconCamo"'), isTrue);
      // Default face enabled, disguise disabled until chosen.
      final defIdx = manifest.indexOf('android:name=".IconDefault"');
      final camoIdx = manifest.indexOf('android:name=".IconCamo"');
      expect(
        manifest
            .substring(defIdx, defIdx + 400)
            .contains('android:enabled="true"'),
        isTrue,
      );
      expect(
        manifest
            .substring(camoIdx, camoIdx + 400)
            .contains('android:enabled="false"'),
        isTrue,
      );
      expect(manifest.contains('@mipmap/ic_launcher_camo'), isTrue);
      expect(manifest.contains('android:label="Notes"'), isTrue);
      // MainActivity no longer carries the LAUNCHER filter
      // itself (exactly the two alias filters remain).
      expect(
        'android.intent.category.LAUNCHER'.allMatches(manifest).length,
        3,
        reason: 'two alias filters + the queries intent',
      );
      final kt = _read(
        'android/app/src/main/kotlin/com/ralysnd/ember/MainActivity.kt',
      );
      expect(kt.contains('"setLauncherIcon"'), isTrue);
      expect(kt.contains('DONT_KILL_APP'), isTrue);
      final settings = _read('lib/ui/ember/ember_settings.dart');
      expect(settings.contains('LauncherIconChannel.setCamouflage(v)'), isTrue);
      final shell = _read('lib/ui/ember/ember_shell.dart');
      expect(
        shell.contains(
          'LauncherIconChannel.setCamouflage(widget.settings.camouflageIcon)',
        ),
        isTrue,
      );
    });

    test('camouflage icon: AppSettings default off + stored', () {
      final s = AppSettings();
      expect(s.camouflageIcon, isFalse);
      s.camouflageIcon = true;
      expect(s.toJson()['camouflage_icon'], isTrue);
      // The decode side (AppSettings._decode is private; the
      // read is pinned so the key cannot drift from the write).
      final src = _read('lib/app_settings.dart');
      expect(
        src.contains("camouflageIcon = j['camouflage_icon'] == true;"),
        isTrue,
      );
    });

    testWidgets('camouflage icon: the channel call carries the choice', (
      tester,
    ) async {
      final calls = <MethodCall>[];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('app/android'), (
            call,
          ) async {
            calls.add(call);
            return true;
          });
      addTearDown(
        () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(const MethodChannel('app/android'), null),
      );
      await LauncherIconChannel.setCamouflage(true);
      expect(calls, hasLength(1));
      expect(calls.single.method, 'setLauncherIcon');
      expect(calls.single.arguments['camo'], isTrue);
    });
  });

  group('2161 WARP chain overlay (exit leg)', () {
    Profile tlsProfile() => Profile(
      id: 'p1',
      name: 't',
      protocol: Protocol.vless,
      address: 'example.com',
      port: 443,
      uuidOrPassword: 'b831381d-6324-4d53-ad4f-8cda48b30811',
      security: 'tls',
      sni: 'example.com',
      fingerprint: 'chrome',
    );
    Map<String, dynamic> decode(String config) =>
        (jsonDecode(config) as Map).cast<String, dynamic>();
    List<Map<String, dynamic>> outbounds(Map<String, dynamic> c) =>
        (c['outbounds'] as List)
            .cast<Map>()
            .map((e) => e.cast<String, dynamic>())
            .toList();
    Map<String, dynamic> byTag(Map<String, dynamic> c, String tag) =>
        outbounds(c).firstWhere((o) => o['tag'] == tag);

    test('settings: chainOverlay defaults off, round-trips, both-legs store resolves to the underlay', () {
      final s = XraySettings();
      expect(s.chainOverlay, 'none');
      s.chainOverlay = 'warp';
      expect(XraySettings.fromJson(s.toJson()).chainOverlay, 'warp');
      // A store naming WARP on both legs: the overlay loses.
      final both = s.toJson();
      both['underlay'] = 'warp';
      both['chainOverlay'] = 'warp';
      final restored = XraySettings.fromJson(both);
      expect(restored.underlay, 'warp');
      expect(restored.chainOverlay, 'none');
      // Garbage reads as off.
      expect(
        XraySettings.fromJson(const {'chainOverlay': 'psiphon'}).chainOverlay,
        'none',
      );
    });

    test('builder: overlay config puts WARP at the exit, proxy beneath it', () {
      final c = decode(
        buildTunnelConfig(tlsProfile(), XraySettings(), warpOverlay: true),
      );
      final outs = outbounds(c);
      // The overlay SOCKS outbound leads, wearing 'proxy'.
      expect(outs.first['tag'], 'proxy');
      expect(outs.first['protocol'], 'socks');
      final servers = ((outs.first['settings'] as Map)['servers'] as List)
          .cast<Map>();
      expect(servers.single['address'], '127.0.0.1');
      expect(servers.single['port'], warpSessionPort);
      // The real proxy outbound is retagged ember-exit.
      final exit = byTag(c, chainExitTag);
      expect(exit['protocol'], 'vless');
      // No underlay artefacts: no exit-node, no warp-underlay.
      expect(outs.any((o) => o['tag'] == warpExitTag), isFalse);
      expect(outs.any((o) => o['tag'] == warpUnderlayTag), isFalse);
      // The secondary inbound exists and its rule routes to
      // ember-exit (the warp core egresses through the proxy).
      final inbounds = (c['inbounds'] as List).cast<Map>();
      expect(inbounds.any((i) => i['tag'] == warpSecondaryTag), isTrue);
      final rules = ((c['routing'] as Map)['rules'] as List).cast<Map>();
      final secondaryRule = rules.firstWhere(
        (r) => (r['inboundTag'] as List?)?.contains(warpSecondaryTag) ?? false,
      );
      expect(secondaryRule['outboundTag'], chainExitTag);
    });

    test('builder: without the overlay the config is the plain shape', () {
      final c = decode(buildTunnelConfig(tlsProfile(), XraySettings()));
      final outs = outbounds(c);
      expect(outs.first['tag'], 'proxy');
      expect(outs.first['protocol'], 'vless');
      expect(outs.any((o) => o['tag'] == chainExitTag), isFalse);
      final inbounds = (c['inbounds'] as List).cast<Map>();
      expect(inbounds.any((i) => i['tag'] == warpSecondaryTag), isFalse);
    });

    test(
      'builder: overlay wins over a simultaneously-passed warp underlay',
      () {
        final c = decode(
          buildTunnelConfig(
            tlsProfile(),
            XraySettings(),
            warpUnderlay: true,
            warpOverlay: true,
          ),
        );
        final outs = outbounds(c);
        expect(outs.first['tag'], 'proxy');
        expect(outs.first['protocol'], 'socks');
        expect(outs.any((o) => o['tag'] == chainExitTag), isTrue);
        expect(outs.any((o) => o['tag'] == warpExitTag), isFalse);
        expect(outs.any((o) => o['tag'] == warpUnderlayTag), isFalse);
      },
    );

    test('setters: the same engine cannot be both legs', () async {
      final c = XrayController();
      await c.setUnderlay('warp');
      expect(c.settings.underlay, 'warp');
      await c.setChainOverlay('warp');
      expect(c.settings.chainOverlay, 'none');
      await c.setUnderlay('none');
      await c.setChainOverlay('warp');
      expect(c.settings.chainOverlay, 'warp');
      await c.setUnderlay('warp');
      expect(c.settings.underlay, 'none');
      await c.setChainOverlay('psiphon');
      expect(c.settings.chainOverlay, 'none');
    });

    test('connect path + home chips are wired to the overlay', () {
      final controller = _read('lib/xray/xray_controller.dart');
      expect(controller.contains('warpOverlay: warpOverlayOn'), isTrue);
      expect(controller.contains('(warpChained || warpOverlayOn)'), isTrue);
      final home = _read('lib/ui/ember/ember_home.dart');
      expect(home.contains("xray.setChainOverlay('warp')"), isTrue);
      expect(home.contains("xray.setChainOverlay('none')"), isTrue);
      // PIN UPDATED by build 2167 (WS4): the chip label is
      // localized — ARB key emberHomeExitLeg (en 'Exit leg'),
      // used in ember_home.dart.
      expect(home.contains('emberHomeExitLeg'), isTrue);
    });
  });
}

void _checkpoint4Tests() {
  group('2161 checkpoint 4: core crash auto-recovery + teardown reason', () {
    test('the gate defaults OFF and round-trips', () {
      expect(XraySettings().coreAutoRestart, isFalse);
      final s = XraySettings()..coreAutoRestart = true;
      expect(XraySettings.fromJson(s.toJson()).coreAutoRestart, isTrue);
    });

    test('the consent rides setOn end to end (Dart + Kotlin)', () {
      final platform = _read('lib/xray/xray_platform.dart');
      expect(platform, contains("'coreAutoRestart': coreAutoRestart"));
      final main = _read(
        'android/app/src/main/kotlin/com/ralysnd/ember/MainActivity.kt',
      );
      expect(main, contains('call.argument<Boolean>("coreAutoRestart")'));
      final svc = _read(
        'android/app/src/main/kotlin/com/ralysnd/ember/XrayVpnService.kt',
      );
      expect(svc, contains('EXTRA_CORE_AUTO_RESTART'));
      expect(
        svc,
        contains('putExtra(EXTRA_CORE_AUTO_RESTART, coreAutoRestart)'),
      );
      expect(svc, contains('sessionCoreAutoRestart = coreAutoRestart'));
      // The supervisor's dead-core branch: gate on → the
      // counted in-place restart; a failed restart ends the
      // session there (fail() already ran); gate off → the
      // pre-2161 clean teardown, unchanged.
      expect(svc, contains('recovered2161 = restartCore()'));
      expect(svc, contains('if (!recovered2161) return@execute'));
      expect(svc, contains('onSessionDied("the V2Ray core exited'));
    });

    test('the teardown reason is captured, persisted and shown', () {
      final c = _read('lib/xray/xray_controller.dart');
      expect(c, contains('lastTeardownReason = state.coreProblem'));
      expect(c, contains("'lastTeardownReason': lastTeardownReason"));
      expect(c, contains("doc['lastTeardownReason']"));
      expect(c, contains('lastTeardownReason = \'\';'));
      final home = _read('lib/ui/ember/ember_home.dart');
      // PIN UPDATED by build 2167 (WS4): the Home row is
      // localized — ARB key emberHomeLastSessionEnded (en
      // 'Last session ended: {lastTeardownReason}'), fed
      // xray.lastTeardownReason in ember_home.dart.
      expect(home, contains('emberHomeLastSessionEnded'));
      expect(home, contains('xray.lastTeardownReason'));
    });
  });

  group('2161 checkpoint 4: sidecar fault isolation', () {
    test('the gate defaults OFF and round-trips', () {
      expect(XraySettings().sidecarInPlaceRestart, isFalse);
      final s = XraySettings()..sidecarInPlaceRestart = true;
      expect(XraySettings.fromJson(s.toJson()).sidecarInPlaceRestart, isTrue);
    });

    test('the poll tries ONE in-place restart before the drop', () {
      final c = _read('lib/xray/xray_controller.dart');
      expect(c, contains('_trySidecarInPlaceRestart()'));
      expect(c, contains('if (!settings.sidecarInPlaceRestart'));
      expect(c, contains('_sidecarInPlaceRestartUsed = true'));
      // Both supervision triggers route through it.
      expect('if (!await _trySidecarInPlaceRestart())'.allMatches(c).length, 2);
      // The restart reuses the session's own start path and
      // demands the session's own port back.
      expect(c, contains('final port = await _startSidecarFor(p);'));
      expect(c, contains('if (port != _sessionSidecarPort)'));
      // A fresh session re-arms the one restart.
      expect(c, contains('_sidecarInPlaceRestartUsed = false;'));
    });

    test('a restart in flight shields the session from later ticks', () {
      // Regression lock (2161 adversarial review): the poll
      // has no overlap guard and a restart takes seconds —
      // without the shield, the next supervision pass would
      // read the half-started sidecar as dead and drop the
      // session the restart is saving.
      final c = _read('lib/xray/xray_controller.dart');
      expect(c, contains('!_sidecarRestartInFlight &&'));
      expect(c, contains('_sidecarRestartInFlight = true;'));
      expect(c, contains('_sidecarRestartInFlight = false;'));
    });
  });

  group('2161 checkpoint 4: leak detection warnings', () {
    test('the gate defaults OFF and round-trips', () {
      expect(XraySettings().leakWarnings, isFalse);
      final s = XraySettings()..leakWarnings = true;
      expect(XraySettings.fromJson(s.toJson()).leakWarnings, isTrue);
    });

    test('the verdict: equality leaks, LAN servers are exempt', () {
      bool v(String exit, String base, String addr) =>
          XrayController.leakVerdict2161(
            tunnelExitIp: exit,
            directBaselineIp: base,
            profileAddress: addr,
          );
      expect(v('1.2.3.4', '1.2.3.4', 'de.example.com'), isTrue);
      expect(v('5.6.7.8', '1.2.3.4', 'de.example.com'), isFalse);
      expect(v('', '1.2.3.4', 'de.example.com'), isFalse);
      expect(v('1.2.3.4', '', 'de.example.com'), isFalse);
      expect(v('192.168.1.9', '192.168.1.9', '192.168.1.2'), isFalse);
    });

    test('isLanOrLoopbackHost covers the private shapes', () {
      for (final h in [
        'localhost',
        '10.0.0.5',
        '172.16.0.1',
        '172.31.255.255',
        '192.168.0.1',
        '127.0.0.1',
        '169.254.1.1',
        '::1',
        'fe80::1',
        'fd00::1',
        'nas.local',
      ]) {
        expect(isLanOrLoopbackHost(h), isTrue, reason: h);
      }
      for (final h in [
        'de.example.com',
        '172.32.0.1',
        '8.8.8.8',
        'fc.example.com',
        '',
      ]) {
        expect(isLanOrLoopbackHost(h), isFalse, reason: h);
      }
    });

    test('the warning is wired: problem type, journal, Home row', () {
      final problems = _read('lib/xray/problem_report.dart');
      expect(problems, contains("leakWarning = 'leakWarning'"));
      expect(problems, contains('Possible traffic leak'));
      final c = _read('lib/xray/xray_controller.dart');
      expect(c, contains('_leakCheckTick2161(sample);'));
      expect(c, contains('_maybeCaptureLeakBaseline2161();'));
      expect(c, contains("'directExitBaselineIp': _directExitBaselineIp"));
      expect(c, contains('ProblemTypes.leakWarning'));
      final home = _read('lib/ui/ember/ember_home.dart');
      // PIN UPDATED by build 2167 (WS4): the Home row is
      // localized — ARB key emberHomeLeakWarning (en 'Leak
      // warning: {leakWarning}'), fed xray.leakWarning in
      // ember_home.dart.
      expect(home, contains('emberHomeLeakWarning'));
      expect(home, contains('xray.leakWarning'));
    });
  });

  group('2161 checkpoint 4: Android TV interface', () {
    test('the manifest declares leanback without requiring it', () {
      final m = _read('android/app/src/main/AndroidManifest.xml');
      expect(m, contains('android.software.leanback'));
      expect(m, contains('android.hardware.touchscreen'));
      expect(
        'android.intent.category.LEANBACK_LAUNCHER'.allMatches(m).length,
        2,
        reason:
            'both launcher aliases (default + camouflage) '
            'must stay TV-launchable',
      );
      expect(m, contains('android:banner="@drawable/tv_banner"'));
      final banner = _read('android/app/src/main/res/drawable/tv_banner.xml');
      expect(banner, contains('android:viewportWidth="320"'));
      expect(banner, contains('android:viewportHeight="180"'));
    });
  });
}
