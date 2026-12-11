// Build 2159 — workstream C1 (Scope A security fixes).
// Per-item evidence:
//  - S-1 (High): profile, warp-profile and subscription
//    secrets stop landing in state.json and in backups.
//    The pure scrub/extract/apply helpers are pinned
//    directly; the controller flow is proven end-to-end
//    through a mocked Keystore channel (save → scrubbed
//    file + vaulted blobs → next load rehydrates; a legacy
//    plaintext store loads complete and migrates on the
//    load-triggered save; a vault failure keeps the
//    plaintext document — no secret is ever lost).
//    WarpProfile carries NO secret field today (its toJson
//    is shaping choices only; the Warp device keys live
//    natively) — that empty truth is pinned, not assumed.
//  - D-1 (Low): the two built-in subscriptions are seeded
//    with autoUpdate DISABLED (source pin + behaviour).
//  - O-6 (Low): the adoption-site recordProblem(
//    proofUnverified) is gone (source pin); the re-proof
//    site in refreshState remains the single report source.

import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/iran_features_2147.dart';
import 'package:firefox_vpn/xray/store_secrets.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

const _uuidSentinel = 'SENTINEL-VLESS-UUID-2159';
const _vlessEncSentinel = 'SENTINEL-VLESS-ENCRYPTION-2159';
const _wgKeySentinel = 'SENTINEL-WG-PRIVATE-KEY-2159';
const _wgPskSentinel = 'SENTINEL-WG-PRESHARED-KEY-2159';
const _wgExtraSentinel = 'SENTINEL-WG-EXTRA-KEYS-2159';
const _hy2PassSentinel = 'SENTINEL-HY2-PASSWORD-2159';
const _obfsSentinel = 'SENTINEL-HY2-OBFS-PASSWORD-2159';
const _sshPassSentinel = 'SENTINEL-SSH-PASSWORD-2159';
const _sshKeySentinel = 'SENTINEL-SSH-PRIVATE-KEY-2159';
const _sshKeyPassSentinel = 'SENTINEL-SSH-KEY-PASSPHRASE-2159';
const _tsKeySentinel = 'SENTINEL-TAILSCALE-AUTH-KEY-2159';
const _sudokuSentinel = 'SENTINEL-SUDOKU-OPTIONS-2159';
const _naiveSentinel = 'SENTINEL-NAIVE-EXTRA-PARAMS-2159';
const _deletedUuidSentinel = 'SENTINEL-DELETED-PROFILE-UUID-2159';
const _subUrlSentinel =
    'https://panel.example.com/sub/SENTINEL-SUB-TOKEN-2159';
const _subFallbackSentinel =
    'https://fallback.example.com/sub/SENTINEL-FALLBACK-TOKEN-2159';
const _headerSentinel = 'Bearer SENTINEL-AUTHORIZATION-2159';

const _allSentinels = [
  _uuidSentinel,
  _vlessEncSentinel,
  _wgKeySentinel,
  _wgPskSentinel,
  _wgExtraSentinel,
  _hy2PassSentinel,
  _obfsSentinel,
  _sshPassSentinel,
  _sshKeySentinel,
  _sshKeyPassSentinel,
  _tsKeySentinel,
  _sudokuSentinel,
  _naiveSentinel,
  _deletedUuidSentinel,
  _subUrlSentinel,
  _subFallbackSentinel,
  _headerSentinel,
];

Profile _vlessProfile() => Profile(
  id: 'p-vless',
  name: 'VLESS sentinel',
  protocol: Protocol.vless,
  address: 'vless.example.com',
  uuidOrPassword: _uuidSentinel,
  vlessEncryption: _vlessEncSentinel,
);

Profile _wgProfile() => Profile(
  id: 'p-wg',
  name: 'WG sentinel',
  protocol: Protocol.wireguard,
  address: 'wg.example.com',
  secretKey: _wgKeySentinel,
  preSharedKey: _wgPskSentinel,
  wgExtraKeys: '{"i":{"SentinelKey":"$_wgExtraSentinel"}}',
);

Profile _hy2Profile() => Profile(
  id: 'p-hy2',
  name: 'HY2 sentinel',
  protocol: Protocol.hysteria2,
  address: 'hy2.example.com',
  uuidOrPassword: _hy2PassSentinel,
  obfsPassword: _obfsSentinel,
);

Profile _sshProfile() => Profile(
  id: 'p-ssh',
  name: 'SSH sentinel',
  protocol: Protocol.ssh,
  address: 'ssh.example.com',
  sshPassword: _sshPassSentinel,
  sshPrivateKey: _sshKeySentinel,
  sshPrivateKeyPassphrase: _sshKeyPassSentinel,
  tailscaleAuthKey: _tsKeySentinel,
  sudokuOptions: _sudokuSentinel,
  naiveExtraParams: _naiveSentinel,
);

Subscription _sentinelSub() {
  final deleted = Profile(
    id: 'p-deleted',
    name: 'Deleted sentinel',
    protocol: Protocol.vless,
    address: 'deleted.example.com',
    uuidOrPassword: _deletedUuidSentinel,
  );
  return Subscription(
    id: 's-sentinel',
    name: 'Sentinel sub',
    url: _subUrlSentinel,
    fallbackUrl: _subFallbackSentinel,
    customHeaders: {'Authorization': _headerSentinel},
    deletedProfileKeys: const ['tombstone-1'],
    deletedProfileData: {'tombstone-1': deleted.toJson()},
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('S-1 — the pure helpers', () {
    test('the field sets are exactly the audited ones', () {
      expect(profileSecretFields, {
        'uuidOrPassword',
        'sshPassword',
        'sshPrivateKey',
        'sshPrivateKeyPassphrase',
        'secretKey',
        'preSharedKey',
        'obfsPassword',
        'tailscaleAuthKey',
        'vlessEncryption',
        'sudokuOptions',
        'naiveExtraParams',
        'wgExtraKeys',
      });
      expect(subscriptionSecretFields, {
        'url',
        'fallbackUrl',
        'customHeaders',
      });
      expect(profileSecretsVaultKey('p1'), 'profile_secrets_p1');
      expect(subscriptionSecretsVaultKey('s1'), 'subscription_secrets_s1');
      expect(warpProfileSecretsVaultKey, 'warp_profile_secrets');
    });

    test('WarpProfile.toJson carries no secret field today', () {
      // The S-1 premise for the warp section: inspect the
      // real toJson — every key is a shaping choice, none
      // is a credential, and none overlaps the profile
      // secret set. If a future build adds a warp secret,
      // this pin fails and warpProfileSecretFields must
      // name it.
      final keys = WarpProfile().toJson().keys.toSet();
      expect(keys.intersection(profileSecretFields), isEmpty);
      expect(warpProfileSecretFields, isEmpty);
      expect(extractWarpProfileSecrets(WarpProfile().toJson()), isEmpty);
    });

    test('scrub blanks exactly the secret fields; extract/apply '
        'round-trips them', () {
      final j = _wgProfile().toJson();
      final blob = extractProfileSecrets(j);
      expect(blob['secretKey'], _wgKeySentinel);
      expect(blob['preSharedKey'], _wgPskSentinel);
      expect(blob['wgExtraKeys'], contains(_wgExtraSentinel));
      final scrubbed = scrubProfileJson(j);
      expect(scrubbed['secretKey'], '');
      expect(scrubbed['preSharedKey'], '');
      expect(scrubbed['wgExtraKeys'], '');
      expect(scrubbed['address'], 'wg.example.com');
      expect(jsonEncode(scrubbed).contains('SENTINEL'), isFalse);
      final restored = applyProfileSecrets(scrubbed, blob);
      expect(restored['secretKey'], _wgKeySentinel);
      expect(restored['preSharedKey'], _wgPskSentinel);
      expect(restored['wgExtraKeys'], j['wgExtraKeys']);
    });

    test('a subscription scrub covers the URLs, the headers and '
        'the retained deleted profiles; apply restores all', () {
      final j = _sentinelSub().toJson();
      final blob = extractSubscriptionSecrets(j);
      expect(blob['url'], _subUrlSentinel);
      expect(blob['fallbackUrl'], _subFallbackSentinel);
      expect(
        (blob['customHeaders'] as Map)['Authorization'],
        _headerSentinel,
      );
      final folded =
          (blob[deletedProfileDataBlobKey] as Map)['tombstone-1'] as Map;
      expect(folded['uuidOrPassword'], _deletedUuidSentinel);

      final scrubbed = scrubSubscriptionJson(j);
      expect(scrubbed['url'], '');
      expect(scrubbed['fallbackUrl'], '');
      expect(scrubbed['customHeaders'], isEmpty);
      expect(jsonEncode(scrubbed).contains('SENTINEL'), isFalse);

      final restored = applySubscriptionSecrets(scrubbed, blob);
      expect(restored['url'], _subUrlSentinel);
      expect(restored['fallbackUrl'], _subFallbackSentinel);
      expect(
        (restored['customHeaders'] as Map)['Authorization'],
        _headerSentinel,
      );
      final restoredDeleted =
          (restored['deletedProfileData'] as Map)['tombstone-1'] as Map;
      expect(restoredDeleted['uuidOrPassword'], _deletedUuidSentinel);
    });

    test('apply never overwrites a non-empty document value '
        '(the doc-wins rule)', () {
      final j = _vlessProfile().toJson();
      final applied = applyProfileSecrets(j, {
        'uuidOrPassword': 'vault-value-must-not-win',
      });
      expect(applied['uuidOrPassword'], _uuidSentinel);
    });
  });

  group('S-1 — the controller vault flow', () {
    late Directory tempDir;
    late Map<String, String> vault;
    var vaultOk = true;

    File stateFile() => File('${tempDir.path}/xray/state.json');

    setUp(() async {
      tempDir = await Directory.systemTemp.createTemp('ember2159-');
      vault = {};
      vaultOk = true;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('app/android'), (
            call,
          ) async {
            switch (call.method) {
              case 'dataDir':
                return '${tempDir.path}/core';
              case 'secretStore':
                if (!vaultOk) return false;
                final args = call.arguments as Map;
                vault[args['key'] as String] = args['value'] as String;
                return true;
              case 'secretLoad':
                final args = call.arguments as Map;
                return vault[args['key'] as String];
              case 'secretDelete':
                final args = call.arguments as Map;
                vault.remove(args['key'] as String);
                return null;
              default:
                return null;
            }
          });
    });

    tearDown(() async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('app/android'), null);
      for (var i = 0; i < 10; i++) {
        try {
          await tempDir.delete(recursive: true);
          break;
        } on FileSystemException {
          await Future<void>.delayed(const Duration(milliseconds: 100));
        }
      }
    });

    Future<XrayController> loadedController() async {
      final c = XrayController();
      await c.load();
      return c;
    }

    Future<void> settleDispose(XrayController c) async {
      // load()/save() fire unawaited tails; let them land
      // before disposing (a tail's notifyListeners on a
      // disposed controller is a debug assert).
      await Future<void>.delayed(const Duration(milliseconds: 100));
      c.dispose();
    }

    void seedSentinels(XrayController c) {
      c.profiles.addAll([
        _vlessProfile(),
        _wgProfile(),
        _hy2Profile(),
        _sshProfile(),
      ]);
      c.subscriptions.add(_sentinelSub());
      c.warpProfile.peer = '203.0.113.7:2408';
    }

    test('(a) the export doc and the disk doc contain NO sentinel '
        'secret; the vault holds every blob', () async {
      final c = await loadedController();
      seedSentinels(c);
      final backup = await c.exportBackup();
      expect(backup, isNotNull);
      for (final s in _allSentinels) {
        expect(backup!.contains(s), isFalse, reason: 'export leaks $s');
      }
      final disk = await stateFile().readAsString();
      for (final s in _allSentinels) {
        expect(disk.contains(s), isFalse, reason: 'state.json leaks $s');
      }
      // The warp section rides the export whole — it has
      // no secrets to scrub (pinned above), so its shaping
      // values are still there.
      final doc = jsonDecode(backup!) as Map<String, dynamic>;
      expect((doc['warpProfile'] as Map)['peer'], '203.0.113.7:2408');
      // The vault holds the blobs, keyed as specified.
      expect(
        vault['profile_secrets_p-vless'],
        contains(_uuidSentinel),
      );
      expect(vault['profile_secrets_p-wg'], contains(_wgKeySentinel));
      expect(vault['profile_secrets_p-hy2'], contains(_obfsSentinel));
      expect(vault['profile_secrets_p-ssh'], contains(_sshKeySentinel));
      expect(
        vault['subscription_secrets_s-sentinel'],
        contains(_subUrlSentinel),
      );
      expect(
        vault['subscription_secrets_s-sentinel'],
        contains(_deletedUuidSentinel),
      );
      await settleDispose(c);
    });

    test('(b) round-trip: a scrubbed store rehydrates every '
        'sentinel from the vault on the next load', () async {
      final c1 = await loadedController();
      seedSentinels(c1);
      await c1.save();
      await settleDispose(c1);

      final c2 = await loadedController();
      final vless = c2.profiles.firstWhere((p) => p.id == 'p-vless');
      expect(vless.uuidOrPassword, _uuidSentinel);
      expect(vless.vlessEncryption, _vlessEncSentinel);
      final wg = c2.profiles.firstWhere((p) => p.id == 'p-wg');
      expect(wg.secretKey, _wgKeySentinel);
      expect(wg.preSharedKey, _wgPskSentinel);
      expect(wg.wgExtraKeys, contains(_wgExtraSentinel));
      final hy2 = c2.profiles.firstWhere((p) => p.id == 'p-hy2');
      expect(hy2.uuidOrPassword, _hy2PassSentinel);
      expect(hy2.obfsPassword, _obfsSentinel);
      final ssh = c2.profiles.firstWhere((p) => p.id == 'p-ssh');
      expect(ssh.sshPassword, _sshPassSentinel);
      expect(ssh.sshPrivateKey, _sshKeySentinel);
      expect(ssh.sshPrivateKeyPassphrase, _sshKeyPassSentinel);
      expect(ssh.tailscaleAuthKey, _tsKeySentinel);
      expect(ssh.sudokuOptions, _sudokuSentinel);
      expect(ssh.naiveExtraParams, _naiveSentinel);
      final sub = c2.subscriptions.single;
      expect(sub.url, _subUrlSentinel);
      expect(sub.fallbackUrl, _subFallbackSentinel);
      expect(sub.customHeaders['Authorization'], _headerSentinel);
      expect(
        sub.deletedProfileData['tombstone-1']!['uuidOrPassword'],
        _deletedUuidSentinel,
      );
      await settleDispose(c2);
    });

    test('(c) a legacy plaintext store loads complete and the '
        'load-triggered save rewrites it scrubbed', () async {
      await stateFile().parent.create(recursive: true);
      await stateFile().writeAsString(
        jsonEncode({
          'schemaVersion': 1,
          'profiles': [_vlessProfile().toJson(), _wgProfile().toJson()],
          'subscriptions': [_sentinelSub().toJson()],
          'settings': XraySettings().toJson(),
          'warpProfile': WarpProfile().toJson(),
          'selectedProfileId': '',
        }),
      );
      final c = await loadedController();
      // In-memory complete, straight from the document.
      expect(
        c.profiles.firstWhere((p) => p.id == 'p-vless').uuidOrPassword,
        _uuidSentinel,
      );
      expect(c.subscriptions.single.url, _subUrlSentinel);
      // The migration save already ran inside load().
      final disk = await stateFile().readAsString();
      for (final s in _allSentinels) {
        expect(disk.contains(s), isFalse, reason: 'migrated doc leaks $s');
      }
      expect(vault['profile_secrets_p-wg'], contains(_wgKeySentinel));
      expect(
        vault['subscription_secrets_s-sentinel'],
        contains(_headerSentinel),
      );
      await settleDispose(c);
    });

    test('(d) a vault failure keeps the plaintext document '
        '(no secret loss)', () async {
      vaultOk = false;
      final c = await loadedController();
      seedSentinels(c);
      await c.save();
      final disk = await stateFile().readAsString();
      for (final s in _allSentinels) {
        expect(disk.contains(s), isTrue, reason: 'vault failure lost $s');
      }
      expect(vault, isEmpty);
      await settleDispose(c);
    });

    test('deleting a profile and a subscription deletes their '
        'vault blobs', () async {
      final c = await loadedController();
      seedSentinels(c);
      await c.save();
      expect(vault.containsKey('profile_secrets_p-vless'), isTrue);
      expect(vault.containsKey('subscription_secrets_s-sentinel'), isTrue);
      final vless = c.profiles.firstWhere((p) => p.id == 'p-vless');
      await c.deleteProfile(vless);
      expect(vault.containsKey('profile_secrets_p-vless'), isFalse);
      final sub = c.subscriptions.single;
      await c.deleteSubscription(sub);
      expect(vault.containsKey('subscription_secrets_s-sentinel'), isFalse);
      await settleDispose(c);
    });
  });

  group('D-1 — the seeded built-in subscriptions', () {
    test('the seed site passes autoUpdate false (source pin)', () {
      final src = File(
        'lib/xray/xray_controller.dart',
      ).readAsStringSync();
      // PIN UPDATED by build 2170 (F1): the seed's add step
      // moved into the shared _addMissingBuiltIns
      // (ensureBuiltInSubscriptions rides it too); the
      // pinned fact — seeds are created with autoUpdate
      // false — is unchanged.
      final start = src.indexOf('List<Subscription> _addMissingBuiltIns');
      expect(start, greaterThanOrEqualTo(0));
      final site = src.substring(start, start + 1600);
      expect(site, contains('autoUpdate: false'));
      // The global default is untouched (v2rayNG parity).
      final models = File('lib/xray/xray_models.dart').readAsStringSync();
      expect(models, contains('this.autoUpdate = true'));
    });

    test('seeding creates both defaults with autoUpdate off', () async {
      final tempDir = await Directory.systemTemp.createTemp('ember2159-d1-');
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('app/android'), (
            call,
          ) async {
            if (call.method == 'dataDir') return '${tempDir.path}/core';
            return null;
          });
      try {
        final c = XrayController();
        await c.load();
        await c.seedDefaultSubscriptions2147();
        expect(c.subscriptions, hasLength(kDefaultSubscriptions2147.length));
        for (final s in c.subscriptions) {
          expect(s.autoUpdate, isFalse, reason: s.name);
        }
        await Future<void>.delayed(const Duration(milliseconds: 100));
        c.dispose();
      } finally {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(const MethodChannel('app/android'), null);
        // A chained save can land just after the settle
        // delay; the delete retries rather than flaking on
        // the not-empty race (the build2154 pattern).
        for (var i = 0; i < 10; i++) {
          try {
            await tempDir.delete(recursive: true);
            break;
          } on FileSystemException {
            await Future<void>.delayed(const Duration(milliseconds: 100));
          }
        }
      }
    });
  });

  group('O-6 — proof-unverified has exactly two report sources', () {
    test('the adoption site records nothing; the re-proof site '
        'still does, plus the live-probe site (source pins)', () {
      final src = File(
        'lib/xray/xray_controller.dart',
      ).readAsStringSync();
      // Exactly two ProblemTypes.proofUnverified records
      // remain in the controller — the re-proof site (stage
      // 'session proof') and the Build 2183 (diag bundle G5)
      // live-domain-probe site (stage 'live domain probe',
      // once per session, latched by _partialBlockRecordedFor).
      expect('ProblemTypes.proofUnverified'.allMatches(src).length, 2);
      expect(src, contains("stage: 'session proof'"));
      expect(src, contains("stage: 'live domain probe'"));
      expect(src.contains("stage: 'adoption'"), isFalse);
      // The O-6 note marks the adoption site, and the
      // unverified stamp + diagnostics line around it stay.
      expect(src, contains('Build 2159 (O-6)'));
      final adoption = src.indexOf('the data-plane proof now runs in');
      expect(adoption, greaterThanOrEqualTo(0));
      final before = src.substring(adoption - 700, adoption);
      expect(before, contains('withVerified(false)'));
      final after = src.substring(adoption, adoption + 1400);
      expect(after.contains('recordProblem'), isFalse);
    });
  });
}
