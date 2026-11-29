/// Build 2159 (S-3) — the Lantern private-server key leaves
/// plaintext storage.
///
/// Before this build the lantern:// link token (the owner's
/// most sensitive single-server secret) sat PLAINTEXT in
/// lantern_options.json. Now the SecretStore vault holds it
/// under 'lantern_private_key', the options document is
/// written WITHOUT the key, a legacy plaintext document
/// self-migrates at load, and a failed vault write falls
/// back to the pre-2159 plaintext document so a save can
/// never lose the token.
///
/// The controller's store path and the vault both ride the
/// 'app/android' MethodChannel, so the tests mock that one
/// channel: an in-memory vault plus a temp-dir dataDir (the
/// options document lands at <tempDir>/lantern_options.json,
/// because the controller stores it in dataDir's parent).
/// The key used here is a fixture string, never a real key.
library;

import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/lantern/lantern_controller.dart';

const _sentinel = 'SENTINEL-PRIVATE-KEY-2159';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('pure doc helpers', () {
    test('lanternKeyFromDoc reads the legacy plaintext key', () {
      expect(lanternKeyFromDoc({'privateKey': _sentinel}), _sentinel);
      expect(lanternKeyFromDoc(const {}), '');
      expect(lanternKeyFromDoc({'privateKey': null}), '');
    });

    test('lanternDocWithoutKey drops only the key', () {
      final doc = lanternDocWithoutKey({
        'privateMode': true,
        'privateKey': _sentinel,
        'privateName': 'srv',
        'smartRouting': true,
      });
      expect(doc.containsKey('privateKey'), isFalse);
      expect(doc['privateMode'], isTrue);
      expect(doc['privateName'], 'srv');
      expect(doc['smartRouting'], isTrue);
    });

    test('the vault key is the pinned name', () {
      expect(lanternPrivateKeyVaultKey, 'lantern_private_key');
    });
  });

  group('controller — vault-backed private key', () {
    late Directory tempDir;
    late Map<String, String> vault;
    late bool vaultStoreFails;

    File optionsFile() => File('${tempDir.path}/lantern_options.json');

    Future<Map<String, dynamic>> optionsDoc() async =>
        jsonDecode(await optionsFile().readAsString())
            as Map<String, dynamic>;

    setUp(() async {
      tempDir = await Directory.systemTemp.createTemp('ember2159s3-');
      vault = {};
      vaultStoreFails = false;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('app/android'),
              (call) async {
        final args = call.arguments as Map?;
        switch (call.method) {
          case 'dataDir':
            // The controller stores the options document in
            // dataDir's parent, i.e. tempDir itself.
            return '${tempDir.path}/filesDir';
          case 'secretStore':
            if (vaultStoreFails) return false;
            vault[args!['key'] as String] = args['value'] as String;
            return true;
          case 'secretLoad':
            return vault[args!['key'] as String];
          case 'secretDelete':
            vault.remove(args!['key'] as String);
            return null;
          default:
            // lanternState and friends: null reads as the
            // stopped default state.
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

    test('(a) after persist, the doc holds no key and the vault does',
        () async {
      final controller = LanternController();
      await controller.setPrivateKey(_sentinel);

      expect(vault[lanternPrivateKeyVaultKey], _sentinel);
      final raw = await optionsFile().readAsString();
      expect(raw.contains(_sentinel), isFalse);
      final doc = await optionsDoc();
      expect(doc.containsKey('privateKey'), isFalse);
      // The non-secret fields still persist as before.
      expect(doc['privateMode'], isFalse);
      expect(doc['smartRouting'], isFalse);
    });

    test('(a2) a fresh controller loads the key back from the vault',
        () async {
      await LanternController().setPrivateKey(_sentinel);

      final reloaded = LanternController();
      await reloaded.load();
      expect(reloaded.privateKey, _sentinel);
    });

    test('(b) a legacy plaintext doc migrates at load', () async {
      await optionsFile().writeAsString(jsonEncode({
        'privateMode': true,
        'privateKey': _sentinel,
        'privateName': 'srv',
        'privateCountry': 'Netherlands',
        'privateCode': 'NL',
        'selectedTag': '',
        'smartRouting': false,
      }));

      final controller = LanternController();
      await controller.load();

      // The value is preserved, the vault gained it, and the
      // document on disk was rewritten clean.
      expect(controller.privateKey, _sentinel);
      expect(controller.privateMode, isTrue);
      expect(controller.privateName, 'srv');
      expect(vault[lanternPrivateKeyVaultKey], _sentinel);
      final raw = await optionsFile().readAsString();
      expect(raw.contains(_sentinel), isFalse);
      final doc = await optionsDoc();
      expect(doc.containsKey('privateKey'), isFalse);
      expect(doc['privateCountry'], 'Netherlands');
      expect(doc['privateCode'], 'NL');
    });

    test('(b2) migration with a failing vault keeps the doc value',
        () async {
      vaultStoreFails = true;
      await optionsFile().writeAsString(jsonEncode({
        'privateMode': true,
        'privateKey': _sentinel,
        'privateName': 'srv',
        'privateCountry': '',
        'privateCode': '',
        'selectedTag': '',
        'smartRouting': false,
      }));

      final controller = LanternController();
      await controller.load();

      // Never lose the token: the in-memory value lands and
      // the document still carries it for the next attempt.
      expect(controller.privateKey, _sentinel);
      expect(vault.containsKey(lanternPrivateKeyVaultKey), isFalse);
      expect((await optionsDoc())['privateKey'], _sentinel);
    });

    test('(c) a vault failure falls back to the plaintext doc', () async {
      vaultStoreFails = true;
      final controller = LanternController();
      await controller.setPrivateKey(_sentinel);

      expect(vault.containsKey(lanternPrivateKeyVaultKey), isFalse);
      expect((await optionsDoc())['privateKey'], _sentinel);
    });

    test('(d) clearing the private server deletes the vault key', () async {
      final controller = LanternController();
      await controller.setPrivateKey(_sentinel);
      expect(vault[lanternPrivateKeyVaultKey], _sentinel);

      await controller.setPrivateKey('');
      expect(controller.privateKey, '');
      expect(vault.containsKey(lanternPrivateKeyVaultKey), isFalse);
      final raw = await optionsFile().readAsString();
      expect(raw.contains(_sentinel), isFalse);
      expect((await optionsDoc()).containsKey('privateKey'), isFalse);
    });
  });

  group('source wiring', () {
    final src = File('lib/lantern/lantern_controller.dart').readAsStringSync();

    test('persist and load route the key through the vault', () {
      expect(src.contains("const lanternPrivateKeyVaultKey = "
          "'lantern_private_key';"), isTrue);
      expect(src.contains('SecretStore.store(\n        '
          'lanternPrivateKeyVaultKey,'), isTrue);
      expect(src.contains('SecretStore.load(lanternPrivateKeyVaultKey)'),
          isTrue);
      expect(src.contains('SecretStore.delete(lanternPrivateKeyVaultKey)'),
          isTrue);
      // The only 'privateKey' the document write may carry is
      // the failure fallback, gated on the vault result.
      expect(src.contains("if (includeKeyInDoc) 'privateKey': privateKey,"),
          isTrue);
      // load() no longer reads the key straight off the doc.
      expect(src.contains("privateKey = (doc['privateKey'] as String?)"),
          isFalse);
    });
  });
}
