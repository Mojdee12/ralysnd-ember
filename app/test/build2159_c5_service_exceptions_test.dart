// Build 2159 (B12) — the per-service routing exception
// catalogue and its pure compiler.
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/rule_builder_model.dart';
import 'package:firefox_vpn/xray/service_exceptions.dart';

void main() {
  group('Build 2159 (B12): catalogue', () {
    test('Google Play is present with its domain set', () {
      final play = serviceExceptionById('google-play');
      expect(play, isNotNull);
      expect(play!.domains, [
        'play.google.com',
        'android.clients.google.com',
        'dl.google.com',
        'play.googleapis.com',
        'android.googleapis.com',
      ]);
    });

    test('every catalogue id is unique and resolvable', () {
      final ids = [for (final e in serviceExceptionCatalogue) e.id];
      expect(ids.toSet(), hasLength(ids.length));
      for (final id in ids) {
        expect(serviceExceptionById(id), isNotNull);
      }
      expect(serviceExceptionById('no-such-service'), isNull);
    });

    test('an entry compiles to the expected field rule', () {
      final play = serviceExceptionById('google-play')!;
      expect(play.compile(outboundTag: 'direct'), {
        'type': 'field',
        'domain': [
          'play.google.com',
          'android.clients.google.com',
          'dl.google.com',
          'play.googleapis.com',
          'android.googleapis.com',
        ],
        'outboundTag': 'direct',
      });
    });

    test('an entry is also a B6 builder rule compiling identically', () {
      final youtube = serviceExceptionById('youtube')!;
      final result = compileBuilderRule(
        youtube.toBuilderRule(outboundTag: 'proxy'),
      );
      expect(result.issues, isEmpty);
      expect(result.rules, [youtube.compile(outboundTag: 'proxy')]);
    });
  });

  group('Build 2159 (B12): picks compiler', () {
    test('an enabled pick compiles; order follows the catalogue', () {
      final rules = compileServiceExceptions(const [
        ServiceExceptionPick(
          serviceId: 'youtube',
          enabled: true,
          outboundTag: 'proxy',
        ),
        ServiceExceptionPick(
          serviceId: 'google-play',
          enabled: true,
          outboundTag: 'direct',
        ),
      ]);
      expect(rules, hasLength(2));
      expect(rules.first['domain'], contains('play.google.com'));
      expect(rules.first['outboundTag'], 'direct');
      expect(rules.last['outboundTag'], 'proxy');
    });

    test('toggling an entry off compiles to nothing', () {
      expect(
        compileServiceExceptions(const [
          ServiceExceptionPick(serviceId: 'google-play', enabled: false),
        ]),
        isEmpty,
      );
      expect(compileServiceExceptions(const []), isEmpty);
    });

    test('unknown services and outbounds compile to nothing', () {
      expect(
        compileServiceExceptions(const [
          ServiceExceptionPick(serviceId: 'nope', enabled: true),
          ServiceExceptionPick(
            serviceId: 'x',
            enabled: true,
            outboundTag: 'block',
          ),
        ]),
        isEmpty,
      );
    });

    test('picks survive a JSON round-trip', () {
      const pick = ServiceExceptionPick(
        serviceId: 'telegram',
        enabled: true,
        outboundTag: 'proxy',
      );
      final back = ServiceExceptionPick.fromJson(pick.toJson());
      expect(back.serviceId, 'telegram');
      expect(back.enabled, isTrue);
      expect(back.outboundTag, 'proxy');
    });
  });
}
