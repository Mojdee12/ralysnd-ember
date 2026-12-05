// Build 2169 — behavioural locks for the bansos-analysis
// fixes (see build2169_test.dart for the manifest + scope).
//
//   M-2  a failing options save in the Lantern and
//        URnetwork controllers surfaces
//        storeSaveFailedMessage on storeError AND on the
//        lastError surface the pages render, and clears on
//        the next successful save (the build-2071 rule,
//        proven here on the two controllers that lacked
//        it). The write is failed the 2071 way: a
//        DIRECTORY parked at the store's `.tmp` path.
//   L-2  two corruption events in a row keep BOTH damaged
//        documents: the latest at `.corrupt`, the earlier
//        rotated to `.corrupt.1`.
//   L-3  the resilient download throws the REAL failure
//        (a 403), not the via-tunnel precondition, when
//        the direct attempt failed and no tunnel is up;
//        the precondition surfaces only when nothing real
//        was attempted; two real failures keep the
//        last-error rule.
//   L-4  the via-tunnel wrapper no longer clobbers a
//        fresher directive the session sync wrote while
//        its fetch ran; the plain set/restore still holds.
//   L-5  corruptSupportedSchemesInBody names the corrupt
//        supported lines by scheme (raw + base64 bodies),
//        leaves valid lines and unsupported schemes to
//        their own accounting.
//   L-6  buildFromReleaseTag honours its documented
//        contract: 'junk+3000' is not a build tag.
//   L-1  Aether's stamp save (_saveStamp, reached here
//        through the public refreshTrace) surfaces a
//        failed write exactly like its options save —
//        added after adversarial F-3 found L-1 carried
//        only a source pin.

import 'dart:convert';
import 'dart:io';

import 'package:firefox_vpn/aether/aether_controller.dart';
import 'package:firefox_vpn/atomic_json_store.dart';
import 'package:firefox_vpn/lantern/lantern_controller.dart';
import 'package:firefox_vpn/ui/ember/ember_updater.dart';
import 'package:firefox_vpn/urnetwork/ur_engine_controller.dart';
import 'package:firefox_vpn/xray/sub_fetch.dart' as b3;
import 'package:firefox_vpn/xray/sub_fetcher.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('M-2 — store-save surfacing (lantern + urnetwork)', () {
    const channel = MethodChannel('app/android');
    late Directory tmp;

    setUp(() async {
      tmp = await Directory.systemTemp.createTemp('ember2169_m2_');
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            if (call.method == 'dataDir') return '${tmp.path}/data';
            return null;
          });
    });

    tearDown(() async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, null);
      if (await tmp.exists()) await tmp.delete(recursive: true);
    });

    test('lantern: a failing save surfaces, then clears', () async {
      final c = LanternController();
      final optionsFile = File('${tmp.path}/lantern_options.json');
      // Park a directory where the atomic write wants its
      // temp file — the write fails (build 2071's trick).
      await Directory('${optionsFile.path}.tmp').create(recursive: true);
      await c.setSelectedTag('de');
      expect(c.storeError, storeSaveFailedMessage);
      expect(
        c.lastError,
        storeSaveFailedMessage,
        reason: 'the page renders lastError — the failure reaches it',
      );
      await Directory('${optionsFile.path}.tmp').delete();
      await c.setSelectedTag('nl');
      expect(c.storeError, isNull, reason: 'a landed save clears it');
      expect(await optionsFile.exists(), isTrue);
    });

    test('urnetwork: a failing save surfaces, then clears', () async {
      final c = UrEngineController();
      final optionsFile = File('${tmp.path}/urnetwork_engine_options.json');
      await Directory('${optionsFile.path}.tmp').create(recursive: true);
      await c.setAccount('acct-1');
      expect(c.storeError, storeSaveFailedMessage);
      expect(c.lastError, storeSaveFailedMessage);
      await Directory('${optionsFile.path}.tmp').delete();
      await c.setAccount('acct-2');
      expect(c.storeError, isNull, reason: 'a landed save clears it');
      expect(await optionsFile.exists(), isTrue);
    });
  });

  group('L-1 — the aether stamp save surfaces its failures', () {
    const channel = MethodChannel('app/android');
    late Directory tmp;

    setUp(() async {
      tmp = await Directory.systemTemp.createTemp('ember2169_l1_');
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            if (call.method == 'dataDir') return '${tmp.path}/data';
            if (call.method == 'aetherTrace') {
              return <String, String>{'ip': '203.0.113.7', 'loc': 'DE'};
            }
            return null;
          });
    });

    tearDown(() async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, null);
      if (await tmp.exists()) await tmp.delete(recursive: true);
    });

    test('a failing stamp write surfaces, then clears', () async {
      final c = AetherController('cfwarp');
      await c.load();
      final optionsFile = File('${tmp.path}/aether_cfwarp_options.json');
      await Directory('${optionsFile.path}.tmp').create(recursive: true);
      await c.refreshTrace();
      expect(
        c.lastError,
        storeSaveFailedMessage,
        reason: 'the stamp rides the options doc — its failed '
            'write must reach the same surface (build 2071)',
      );
      await Directory('${optionsFile.path}.tmp').delete();
      await c.refreshTrace();
      expect(c.storeError, isNull, reason: 'a landed save clears it');
    });
  });

  group('L-2 — quarantine keeps both corruption generations', () {
    late Directory tmp;

    setUp(() async {
      tmp = await Directory.systemTemp.createTemp('ember2169_l2_');
    });

    tearDown(() async {
      if (await tmp.exists()) await tmp.delete(recursive: true);
    });

    test('the second corruption rotates the first, never deletes it',
        () async {
      final file = File('${tmp.path}/s.json');
      final store = AtomicJsonStore(file);
      await file.writeAsString('garbage-one');
      expect(await store.read(), isNull);
      expect(await File('${file.path}.corrupt').readAsString(), 'garbage-one');
      await file.writeAsString('garbage-two');
      expect(await store.read(), isNull);
      expect(await File('${file.path}.corrupt').readAsString(), 'garbage-two');
      expect(
        await File('${file.path}.corrupt.1').readAsString(),
        'garbage-one',
        reason: 'the first event\u2019s evidence survives the second',
      );
    });

    test('a third corruption keeps the newest two generations', () async {
      final file = File('${tmp.path}/s3.json');
      final store = AtomicJsonStore(file);
      for (final g in ['gen-one', 'gen-two', 'gen-three']) {
        await file.writeAsString(g);
        expect(await store.read(), isNull);
      }
      expect(await File('${file.path}.corrupt').readAsString(), 'gen-three');
      expect(
        await File('${file.path}.corrupt.1').readAsString(),
        'gen-two',
        reason: 'only the oldest generation is ever dropped',
      );
    });
  });

  group('L-3 — resilient fetch error choice', () {
    b3.SubFetchTransport failing(String name, Object error) =>
        b3.SubFetchTransport(
          name: name,
          fetcher:
              (
                String url, {
                String certPin = '',
                String hwid = '',
                Map<String, String> headers = const {},
                String fallbackUrl = '',
                Map<String, String> hosts = const {},
              }) async => throw error,
        );

    test('a real 403 is thrown, not the no-tunnel precondition', () async {
      const forbidden = SubFetchException(
        kind: SubFetchErrorKind.http,
        message: 'The subscription server refused the link (HTTP 403).',
        statusCode: 403,
      );
      await expectLater(
        b3.fetchSubscriptionResilient(
          'https://panel.example.com/sub/x',
          transports: [
            failing('direct', forbidden),
            b3.viaTunnelSubTransport(tunnelSocksPort: () => null),
          ],
        ),
        throwsA(
          isA<SubFetchException>()
              .having((e) => e.statusCode, 'statusCode', 403)
              .having(
                (e) => e.message,
                'message',
                isNot(b3.noTunnelPreconditionMessage),
              ),
        ),
      );
    });

    test('the precondition surfaces when it is the only failure', () async {
      await expectLater(
        b3.fetchSubscriptionResilient(
          'https://panel.example.com/sub/x',
          transports: [b3.viaTunnelSubTransport(tunnelSocksPort: () => null)],
        ),
        throwsA(
          isA<SubFetchException>().having(
            (e) => e.message,
            'message',
            b3.noTunnelPreconditionMessage,
          ),
        ),
      );
    });

    test('two real failures keep the last-error rule', () async {
      const first = SubFetchException(
        kind: SubFetchErrorKind.timeout,
        message: 'first',
      );
      const second = SubFetchException(
        kind: SubFetchErrorKind.http,
        message: 'second',
        statusCode: 500,
      );
      await expectLater(
        b3.fetchSubscriptionResilient(
          'https://panel.example.com/sub/x',
          transports: [failing('direct', first), failing('via-tunnel', second)],
        ),
        throwsA(
          isA<SubFetchException>().having((e) => e.message, 'message', 'second'),
        ),
      );
    });
  });

  group('L-4 — via-tunnel directive compare-and-restore', () {
    setUp(() => subFetchProxyDirective = '');
    tearDown(() => subFetchProxyDirective = '');

    SubscriptionFetcher fakeFetcher(void Function() during) =>
        (
          String url, {
          String certPin = '',
          String hwid = '',
          Map<String, String> headers = const {},
          String fallbackUrl = '',
          Map<String, String> hosts = const {},
        }) async {
          during();
          return const SubResult(profiles: []);
        };

    test('a fresher sync value written mid-fetch is not clobbered', () async {
      final t = b3.viaTunnelSubTransport(
        tunnelSocksPort: () => 10808,
        fetcher: fakeFetcher(() {
          // The session sync lands while the fetch runs:
          // a new session's port is the fresher truth.
          subFetchProxyDirective = 'SOCKS 127.0.0.1:9999';
        }),
      );
      await t.fetcher('https://panel.example.com/sub/x');
      expect(subFetchProxyDirective, 'SOCKS 127.0.0.1:9999');
    });

    test('an untouched directive is restored as before', () async {
      String? seen;
      final t = b3.viaTunnelSubTransport(
        tunnelSocksPort: () => 10808,
        fetcher: fakeFetcher(() {
          seen = subFetchProxyDirective;
        }),
      );
      await t.fetcher('https://panel.example.com/sub/x');
      expect(seen, 'SOCKS 127.0.0.1:10808');
      expect(subFetchProxyDirective, '');
    });
  });

  group('L-5 — corrupt supported lines are named by scheme', () {
    const validVless =
        'vless://11111111-1111-1111-1111-111111111111@a.example.com:443#srv';

    test('raw body: corrupt vless + trojan, valid lines untouched', () {
      final body = [
        validVless,
        'vless://not-a-real-link',
        'trojan://broken',
        'hysteria://h.example.com:443#b', // unsupported — not this ledger
        'just a remark line',
      ].join('\n');
      expect(corruptSupportedSchemesInBody(body), ['vless', 'trojan']);
    });

    test('base64 body: the decoded text is scanned', () {
      final inner = [validVless, 'ss://%%%%'].join('\n');
      final body = base64.encode(utf8.encode(inner));
      expect(corruptSupportedSchemesInBody(body), ['ss']);
    });

    test('a clean body accounts nothing', () {
      expect(corruptSupportedSchemesInBody(validVless), isEmpty);
    });

    test('http(s) lines are endpoints, not corrupt configs (F-4)', () {
      // Build 2097 (C-L8): parseLink refuses http(s) URLs
      // with a path BY DESIGN — they are nested
      // subscription endpoints. The ledger must not call
      // them damage.
      final body = [
        validVless,
        'https://panel.example.com/sub/abc?token=1',
        'http://10.0.0.1:8080/list',
      ].join('\n');
      expect(corruptSupportedSchemesInBody(body), isEmpty);
    });

    test('bare-authority http lines are configs (R2-3)', () {
      // The endpoint skip mirrors parseLink's own line:
      // a bare authority is a proxy candidate — a valid
      // one parses, a malformed one is real damage.
      expect(
        corruptSupportedSchemesInBody('http://10.0.0.1:8080'),
        isEmpty,
        reason: 'a valid bare-authority http proxy parses',
      );
      expect(
        corruptSupportedSchemesInBody('http://[::1'),
        ['http'],
        reason: 'an unclosed bracket is corrupt, and named',
      );
    });
  });

  group('L-6 — the tag parser keeps its contract', () {
    test('a junk prefix before + is not a build tag', () {
      expect(buildFromReleaseTag('junk+3000'), isNull);
      expect(buildFromReleaseTag('v2.2+3000'), isNull);
      expect(buildFromReleaseTag('v+3000'), isNull);
      expect(buildFromReleaseTag('release+2169'), isNull);
    });

    test('the documented shapes still parse', () {
      expect(buildFromReleaseTag('v2169'), 2169);
      expect(buildFromReleaseTag('2169'), 2169);
      // The tag string is parser FIXTURE DATA, not a
      // version pin — build 2170's blanket pin re-point
      // rewrote it once and this line is restored: input
      // and expectation must name the same build.
      expect(buildFromReleaseTag('v2.2.0+2169'), 2169);
    });
  });
}
