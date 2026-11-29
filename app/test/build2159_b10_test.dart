/// Build 2159 (B10) — WireGuard datagram/batch tuning.
///
/// The model ships with defaults equal to the WG Tunnel
/// backend's current behaviour, validation ranges, and a
/// mapper whose coverage is stated exactly. The recon
/// (lib/wireguard/wg_tuning.dart) found NO backend field
/// for any of the three knobs in com.wgtunnel:backend /
/// :parser 1.10.1 — so the mapper's honest output today is
/// three named-unsupported entries and an EMPTY backend
/// argument map. These tests pin that honesty: if a future
/// backend grows a field, the mapper, its coverage text
/// and this test must change together, on purpose.
library;

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/wireguard/wg_tuning.dart';

void main() {
  group('build 2159 (B10) — defaults are the backend\'s behaviour', () {
    test('defaults: one datagram per read, backend buffer, no '
        'connected socket', () {
      const s = WgTuningSettings.defaults;
      expect(s.datagramsPerRead, 1);
      expect(s.sendBufferMtuUnits, 0);
      expect(s.connectedSocket, isFalse);
      expect(const WgTuningSettings(), WgTuningSettings.defaults);
    });

    test('defaults are valid', () {
      expect(WgTuningSettings.defaults.validate(), isEmpty);
      expect(WgTuningSettings.defaults.isValid, isTrue);
    });
  });

  group('build 2159 (B10) — validation ranges', () {
    test('datagramsPerRead bounds are inclusive', () {
      expect(
        const WgTuningSettings(datagramsPerRead: wgDatagramsPerReadMin)
            .isValid,
        isTrue,
      );
      expect(
        const WgTuningSettings(datagramsPerRead: wgDatagramsPerReadMax)
            .isValid,
        isTrue,
      );
      expect(
        const WgTuningSettings(datagramsPerRead: 0).validate(),
        hasLength(1),
      );
      expect(
        const WgTuningSettings(
          datagramsPerRead: wgDatagramsPerReadMax + 1,
        ).validate(),
        hasLength(1),
      );
    });

    test('sendBufferMtuUnits bounds are inclusive, 0 is valid', () {
      expect(
        const WgTuningSettings(sendBufferMtuUnits: 0).isValid,
        isTrue,
      );
      expect(
        const WgTuningSettings(
          sendBufferMtuUnits: wgSendBufferMtuUnitsMax,
        ).isValid,
        isTrue,
      );
      expect(
        const WgTuningSettings(sendBufferMtuUnits: -1).validate(),
        hasLength(1),
      );
      expect(
        const WgTuningSettings(
          sendBufferMtuUnits: wgSendBufferMtuUnitsMax + 1,
        ).validate(),
        hasLength(1),
      );
    });

    test('both fields out of range report both problems', () {
      const s = WgTuningSettings(datagramsPerRead: 0, sendBufferMtuUnits: -1);
      expect(s.validate(), hasLength(2));
      expect(s.isValid, isFalse);
    });

    test('clamped() pulls out-of-range values into range', () {
      const s = WgTuningSettings(
        datagramsPerRead: 9999,
        sendBufferMtuUnits: -5,
        connectedSocket: true,
      );
      final c = s.clamped();
      expect(c.datagramsPerRead, wgDatagramsPerReadMax);
      expect(c.sendBufferMtuUnits, wgSendBufferMtuUnitsMin);
      expect(c.connectedSocket, isTrue);
      expect(c.isValid, isTrue);
    });

    test('JSON round-trips; a corrupt store clamps and defaults', () {
      const s = WgTuningSettings(
        datagramsPerRead: 8,
        sendBufferMtuUnits: 4,
        connectedSocket: true,
      );
      expect(WgTuningSettings.fromJson(s.toJson()), s);
      final corrupt = WgTuningSettings.fromJson({
        'datagramsPerRead': 100000,
        'sendBufferMtuUnits': 'junk',
        'connectedSocket': 'junk',
      });
      expect(corrupt.datagramsPerRead, wgDatagramsPerReadMax);
      expect(corrupt.sendBufferMtuUnits, 0);
      expect(corrupt.connectedSocket, isFalse);
      expect(WgTuningSettings.fromJson(const {}), WgTuningSettings.defaults);
    });
  });

  group('build 2159 (B10) — the mapper\'s stated coverage', () {
    final mapping = mapWgTuningToBackend(
      const WgTuningSettings(
        datagramsPerRead: 16,
        sendBufferMtuUnits: 8,
        connectedSocket: true,
      ),
    );

    test('one entry per knob, in knob order', () {
      expect(mapping.entries.map((e) => e.knob), WgTuningKnob.values);
    });

    test('every knob carries its requested value', () {
      expect(mapping[WgTuningKnob.datagramsPerRead].requestedValue, '16');
      expect(mapping[WgTuningKnob.sendBufferMtuUnits].requestedValue, '8');
      expect(mapping[WgTuningKnob.connectedSocket].requestedValue, 'true');
    });

    test('NO knob passes through today — each is named-unsupported '
        'with no backend target', () {
      for (final entry in mapping.entries) {
        expect(
          entry.disposition,
          WgKnobDisposition.namedUnsupported,
          reason: '${entry.knob} must not pretend to be wired',
        );
        expect(entry.isPassThrough, isFalse);
        expect(entry.backendTarget, isNull);
        expect(entry.note, isNotEmpty);
      }
      expect(mapping.passThroughCount, 0);
    });

    test('the backend argument map is EMPTY — nothing is handed '
        'to the backend', () {
      expect(mapping.backendArguments, isEmpty);
    });

    test('the coverage summary says 0 of 3, verbatim-checkable', () {
      expect(mapping.coverageSummary, contains('0 of 3'));
      expect(mapping.coverageSummary, contains('1.10.1'));
    });

    test('the defaults map to the same zero coverage', () {
      final m = mapWgTuningToBackend(WgTuningSettings.defaults);
      expect(m.passThroughCount, 0);
      expect(m.backendArguments, isEmpty);
      expect(m[WgTuningKnob.datagramsPerRead].requestedValue, '1');
      expect(m[WgTuningKnob.connectedSocket].requestedValue, 'false');
    });

    test('an out-of-range store maps its clamped self', () {
      final m = mapWgTuningToBackend(
        const WgTuningSettings(datagramsPerRead: 9999),
      );
      expect(
        m[WgTuningKnob.datagramsPerRead].requestedValue,
        '$wgDatagramsPerReadMax',
      );
    });
  });
}
