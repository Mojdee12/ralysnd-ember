/// Build 2181 gates, host side: F1 — the shared relay choice,
/// the staged relay-test report model (and its secret-free copy
/// text), and the WARP-backup gate's default; F2 — the pure
/// backup decision. The live relay test, the core's fallback and
/// the real backup connect are device-side; their evidence is
/// the core's Go tests, the packaging gates and the owner's
/// device test.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/aether/aether_controller.dart';
import 'package:firefox_vpn/app_settings.dart';
import 'package:firefox_vpn/core/core_api.dart';
import 'package:firefox_vpn/core/core_controller.dart';
import 'package:firefox_vpn/psiphon/psiphon_controller.dart';
import 'package:firefox_vpn/ui/ember/mozilla_bootstrap.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';

void main() {
  group('F1: shared relay choice', () {
    test('the picker offers shared', () {
      expect(AppSettings.bootstrapChoices, contains('shared'));
    });

    test('donorName names shared', () {
      expect(MozillaBootstrap.donorName('shared'), 'Shared relay');
    });

    test('statusLine says honestly that shared has no relay host', () {
      final line = MozillaBootstrap.statusLine(
        donor: 'shared',
        connected: false,
        busy: false,
        busyLabel: '',
        passExpiresAt: 0,
        now: DateTime.fromMillisecondsSinceEpoch(0),
      );
      // Build 2183 (F1): the 2181 pin promised a handoff
      // through the shared pool — but the pool's manifest is
      // EMPTY by design, so 'shared' arms zero nodes. The
      // line now says no relay host is configured instead.
      expect(
        line,
        'Shared relay: no relay host configured — the pool has no nodes yet.',
      );
    });
  });

  group('F1 FIX (review M1): shared-relay flag resets on other donors', () {
    test('only shared arms the pool', () {
      expect(MozillaBootstrap.sharedRelayEnabledForDonor('shared'), isTrue);
    });

    test('every other donor disarms it', () {
      for (final donor in ['off', 'relay', 'psiphon', 'v2ray', 'warp']) {
        expect(
          MozillaBootstrap.sharedRelayEnabledForDonor(donor),
          isFalse,
          reason: '$donor must write shared_relay_enabled=false',
        );
      }
    });

    test('prepareIfNeeded writes the flag for non-shared donors too', () {
      final src = File(
        'lib/ui/ember/mozilla_bootstrap.dart',
      ).readAsStringSync();
      final body = src.substring(src.indexOf('Future<BootstrapVerdict> prepareIfNeeded'));
      // No 'shared'-only write remains: the write consults
      // the helper, so a 'shared' connect followed by any
      // other donor leaves the core flag false.
      expect(body, contains('sharedRelayEnabledForDonor(donor)'));
      expect(body, isNot(contains("network['shared_relay_enabled'] = true;")));
    });
  });

  group('F1 FIX (review M5): legacy relay-key migration', () {
    // A fake core + a mocked SecretStore vault, so the
    // migration runs end to end without a real core. The
    // fake core is an injected HttpClient, not a socket:
    // flutter_test stubs dart:io HttpClient to answer 400
    // to every request, so a loopback HttpServer cannot be
    // reached from a test at all.
    late String? vaultKey;
    late String? fileKey;
    late List<Map<String, Object?>> posts;

    Future<({int status, Map<String, Object?> json})> fakeCore(
      String method,
      Uri uri,
      Map<String, Object?> body,
    ) async {
      switch ((method, uri.path)) {
        case ('GET', '/api/settings'):
          final network = <String, Object?>{
            'bootstrap_relay_url': 'https://relay.example.workers.dev',
          };
          if (fileKey != null) network['bootstrap_relay_key'] = fileKey;
          return (status: 200, json: {'config': {'network': network}});
        case ('GET', '/api/status'):
          // Enough for CoreController.refresh() to connect:
          // the status read is what installs the API handle.
          return (
            status: 200,
            json: {
              'state': {'phase': 'off', 'message': ''},
              'accounts': {},
            },
          );
        case ('GET', '/api/logs'):
          return (status: 200, json: {'entries': []});
        case ('GET', '/api/accounts'):
          return (status: 200, json: {'accounts': []});
        case ('POST', '/api/bootstrap/relay'):
          posts.add({'path': uri.path, ...body});
          // The core's save clears the file key.
          fileKey = null;
          return (status: 200, json: {'ok': true});
        case ('POST', '/api/relay/key'):
          posts.add({'path': uri.path, ...body});
          return (status: 200, json: {'ok': true});
        default:
          return (status: 404, json: {'error': 'not found'});
      }
    }

    setUp(() async {
      TestWidgetsFlutterBinding.ensureInitialized();
      vaultKey = null;
      fileKey = 'legacy-plaintext-key';
      posts = [];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('app/android'), (
            call,
          ) async {
            switch (call.method) {
              case 'secretLoad':
                return vaultKey;
              case 'secretStore':
                vaultKey =
                    (call.arguments as Map)['value'] as String?;
                return true;
              case 'secretDelete':
                vaultKey = null;
                return null;
              default:
                return null;
            }
          });
    });

    tearDown(() async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(
            const MethodChannel('app/android'),
            null,
          );
    });

    Future<MozillaBootstrap> bootstrap() async {
      final core = CoreController(
        () async => CoreApi(
          // Never dialed: the injected client answers.
          CoreEndpoint(Uri.parse('http://127.0.0.1:1'), 'test-token'),
          client: _FakeHttpClient(fakeCore),
        ),
      );
      // The controller only installs its API handle on a
      // refresh — the shell's poller does this at startup,
      // so the migration's settings() call lands on a live
      // handle, exactly as in production.
      await core.refresh();
      return MozillaBootstrap(
        core: core,
        settings: AppSettings(),
        psiphon: PsiphonController(),
        xray: XrayController(),
        warp: AetherController('cfwarp'),
      );
    }

    test('copies a legacy file key to the vault and clears it', () async {
      final b = await bootstrap();
      expect(await b.migrateLegacyRelayKey(), isTrue);
      // The vault now holds the legacy key — the file copy is
      // the only copy no more.
      expect(vaultKey, 'legacy-plaintext-key');
      // The clear call kept the URL and emptied the key.
      final clear = posts.where(
        (p) => p['path'] == '/api/bootstrap/relay',
      );
      expect(clear, hasLength(1));
      expect(clear.single['url'], 'https://relay.example.workers.dev');
      expect(clear.single['key'], '');
      // The vault key was re-pushed, so the relay keeps
      // working with no gap.
      final push = posts.where((p) => p['path'] == '/api/relay/key');
      expect(push, hasLength(1));
      expect(push.single['key'], 'legacy-plaintext-key');
      // Second run finds nothing left to migrate.
      expect(await b.migrateLegacyRelayKey(), isFalse);
    });

    test('a vault key already there wins over the legacy key', () async {
      vaultKey = 'newer-vault-key';
      final b = await bootstrap();
      expect(await b.migrateLegacyRelayKey(), isTrue);
      expect(vaultKey, 'newer-vault-key');
      final push = posts.where((p) => p['path'] == '/api/relay/key');
      expect(push.single['key'], 'newer-vault-key');
    });

    test('nothing to migrate when the file holds no key', () async {
      fileKey = null;
      final b = await bootstrap();
      expect(await b.migrateLegacyRelayKey(), isFalse);
      expect(posts, isEmpty);
      expect(vaultKey, isNull);
    });
  });

  group('F1: relay test report', () {
    Map<String, Object?> reportJson() => {
      'ok': true,
      'host': 'relay.example.workers.dev',
      // A hostile payload: a key smuggled into the report must
      // never reach the copy text (the model never holds one).
      'key': 'supersecretkey123',
      'secret': 'supersecretkey123',
      'steps': [
        {
          'stage': 'dns',
          'status': 'ok',
          'code': '',
          'detail': 'resolved in 12 ms',
          'elapsed_ms': 12,
        },
        {
          'stage': 'secret',
          'status': 'ok',
          'code': '',
          'detail': 'accepted',
          'elapsed_ms': 40,
        },
        {'stage': 'response', 'status': 'skipped', 'code': '', 'detail': ''},
      ],
    };

    test('parses ok, host and stages', () {
      final r = RelayTestResult.fromJson(reportJson());
      expect(r.ok, isTrue);
      expect(r.host, 'relay.example.workers.dev');
      expect(r.steps.length, 3);
      expect(r.steps[0].stage, 'dns');
      expect(r.steps[0].passed, isTrue);
      expect(r.steps[2].skipped, isTrue);
    });

    test('copy text carries stage lines and never a secret', () {
      final text = RelayTestResult.fromJson(reportJson()).copyText();
      expect(text, contains('dns: ok'));
      expect(text, contains('secret: ok'));
      expect(text, contains('Result: passed'));
      expect(text, isNot(contains('supersecretkey123')));
      expect(text, isNot(contains('key:')));
    });

    test('a failed report copies as failed', () {
      final r = RelayTestResult.fromJson({
        'ok': false,
        'host': 'relay.example.workers.dev',
        'steps': [
          {
            'stage': 'connect',
            'status': 'error',
            'code': 'no_route',
            'detail': 'connection refused',
            'elapsed_ms': 5,
          },
        ],
      });
      expect(r.ok, isFalse);
      expect(r.copyText(), contains('Result: failed'));
      expect(r.copyText(), contains('connect: error (no_route)'));
    });

    test('missing fields default instead of throwing', () {
      final r = RelayTestResult.fromJson({});
      expect(r.ok, isFalse);
      expect(r.host, isEmpty);
      expect(r.steps, isEmpty);
      final step = RelayTestStep.fromJson({});
      expect(step.stage, isEmpty);
      expect(step.elapsedMs, 0);
      expect(step.passed, isFalse);
    });
  });

  group('F2: WARP backup gate', () {
    late Directory dir;

    setUp(() => dir = Directory.systemTemp.createTempSync('b2181_'));
    tearDown(() => dir.deleteSync(recursive: true));

    test('defaults off', () async {
      final s = await AppSettings.load(dir.path);
      expect(s.mozillaWarpBackupEnabled, isFalse);
    });

    test('a turned-on gate survives a reload', () async {
      final s = await AppSettings.load(dir.path);
      s.update(mozillaWarpBackupEnabled: true);
      final file = File('${dir.path}/app-settings.json');
      final deadline = DateTime.now().add(const Duration(seconds: 5));
      var landed = false;
      while (!landed && DateTime.now().isBefore(deadline)) {
        try {
          final doc =
              jsonDecode(await file.readAsString()) as Map<String, dynamic>;
          landed = doc['mozilla_warp_backup_enabled'] == true;
        } catch (_) {
          landed = false;
        }
        if (!landed) {
          await Future<void>.delayed(const Duration(milliseconds: 25));
        }
      }
      expect(landed, isTrue, reason: 'settings file did not land in 5 s');
      final again = await AppSettings.load(dir.path);
      expect(again.mozillaWarpBackupEnabled, isTrue);
    });
  });

  group('F2: backup decision', () {
    test('gate off means no backup', () {
      expect(
        MozillaWarpBackup.shouldAttempt(
          gateOn: false,
          mozillaFailed: true,
          chainRunning: false,
        ),
        isFalse,
      );
    });

    test('Mozilla failed with the gate on means attempt', () {
      expect(
        MozillaWarpBackup.shouldAttempt(
          gateOn: true,
          mozillaFailed: true,
          chainRunning: false,
        ),
        isTrue,
      );
    });

    test('Mozilla up means no backup', () {
      expect(
        MozillaWarpBackup.shouldAttempt(
          gateOn: true,
          mozillaFailed: false,
          chainRunning: false,
        ),
        isFalse,
      );
    });

    test('a running chain means no backup', () {
      expect(
        MozillaWarpBackup.shouldAttempt(
          gateOn: true,
          mozillaFailed: true,
          chainRunning: true,
        ),
        isFalse,
      );
    });
  });
}

/// In-memory stand-in for the core's HTTP API (M5 group above):
/// routes CoreApi's requests to a handler without a socket.
/// Only the members CoreApi touches are implemented; the rest
/// fall through to noSuchMethod (setters swallow, anything
/// else throws — a call CoreApi never makes).
class _FakeHttpClient implements HttpClient {
  _FakeHttpClient(this._handler);

  final Future<({int status, Map<String, Object?> json})> Function(
    String method,
    Uri uri,
    Map<String, Object?> body,
  ) _handler;

  @override
  void close({bool force = false}) {}

  @override
  Future<HttpClientRequest> openUrl(String method, Uri url) async =>
      _FakeHttpRequest(method, url, _handler);

  @override
  dynamic noSuchMethod(Invocation invocation) {
    if (invocation.isSetter) return null;
    return super.noSuchMethod(invocation);
  }
}

class _FakeHttpHeaders implements HttpHeaders {
  @override
  void set(String name, Object value, {bool preserveHeaderCase = false}) {}

  @override
  dynamic noSuchMethod(Invocation invocation) {
    if (invocation.isSetter) return null;
    return super.noSuchMethod(invocation);
  }
}

class _FakeHttpRequest implements HttpClientRequest {
  _FakeHttpRequest(this._method, this._uri, this._handler);

  final String _method;
  final Uri _uri;
  final Future<({int status, Map<String, Object?> json})> Function(
    String method,
    Uri uri,
    Map<String, Object?> body,
  ) _handler;
  final _body = StringBuffer();

  @override
  HttpHeaders get headers => _FakeHttpHeaders();

  @override
  void write(Object? obj) => _body.write(obj);

  @override
  Future<HttpClientResponse> close() async {
    final body = _body.isEmpty
        ? <String, Object?>{}
        : (jsonDecode(_body.toString()) as Map).cast<String, Object?>();
    final r = await _handler(_method, _uri, body);
    return _FakeHttpResponse(r.status, jsonEncode(r.json));
  }

  @override
  dynamic noSuchMethod(Invocation invocation) {
    if (invocation.isSetter) return null;
    return super.noSuchMethod(invocation);
  }
}

class _FakeHttpResponse implements HttpClientResponse {
  _FakeHttpResponse(this.statusCode, this._text);

  @override
  final int statusCode;
  final String _text;

  @override
  Stream<S> transform<S>(StreamTransformer<List<int>, S> transformer) =>
      Stream<S>.value(_text as S);

  @override
  dynamic noSuchMethod(Invocation invocation) {
    if (invocation.isSetter) return null;
    return super.noSuchMethod(invocation);
  }
}
