// Build 2181 — W-XRAY gap-closure contract tests.
//
// Each test pins a gap closed by W-XRAY against the
// build2181 delta study, or a verification pin for a
// feature verified as-is:
// - F3 (Mullvad racing): candidate dedup is namespaced —
//   a Lab candidate reusing a shape id (s1–s3) races as
//   its own candidate instead of being dropped by the
//   shape's entry.
// - F7 (LxBox SPEC 019 pools): FNV-64a slot hash
//   (verified against the known FNV-64a vector), slot
//   homing for unassigned keys, slot-preserving reserve
//   replacement (slotNodes), and the GetPool-shaped
//   snapshot (slot · node · delay).
// - F8 (AdGuard dynamic selection): the policy never
//   picks a profile with no success, and never picks
//   anything when no outcomes exist on the network.
// - F6 (leak warnings): the verdict boundary — equality
//   leaks for a public server, never for a LAN server.

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/balancer_pool.dart';
import 'package:firefox_vpn/xray/dynamic_selection.dart';
import 'package:firefox_vpn/xray/method_race.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

BalancerPool _pool({int threshold = 3}) => BalancerPool(
  const BalancerPoolDefinition(
    memberIds: ['a', 'b'],
    reserveIds: ['r'],
  ),
  nodes: const [
    PoolNode(id: 'a', address: 'a.example.com:443'),
    PoolNode(id: 'b', address: 'b.example.com:443'),
    PoolNode(id: 'r', address: 'r.example.com:443'),
  ],
  failureThreshold: threshold,
  failureWindow: const Duration(seconds: 60),
  quarantineDuration: const Duration(minutes: 2),
);

void main() {
  group('Build 2181 (F3): method-race candidate dedup is namespaced', () {
    test('shape transforms race once; the 4th slot is a distinct Lab method', () {
      final p = Profile(
        id: 'p1',
        name: 'Node 1',
        protocol: Protocol.vless,
        address: 'a.example.com',
        port: 443,
        uuidOrPassword: '00000000-0000-0000-0000-000000000001',
        network: 'ws',
        path: '/ws',
        security: 'tls',
        sni: 'cdn.example.com',
      );
      final candidates = methodRaceCandidates(p);
      // Shapes s1–s3 race as shapes; the Lab's s0–s3 ARE
      // those same transforms (profileWithCandidate
      // delegates to profileWithShape), so they must not
      // race a second time under the Lab namespace — the
      // 4th slot goes to the first distinct Lab method.
      expect(candidates.length, methodRaceMaxCandidates);
      expect(
        [for (final c in candidates) '${c.isShape ? 'shape' : 'lab'}:${c.id}'],
        ['shape:s1', 'shape:s2', 'shape:s3', 'lab:af-mirage'],
      );
      // The baseline (s0) never races in either namespace:
      // the normal connect dials it anyway.
      expect(candidates.where((c) => c.id == 's0'), isEmpty);
    });

    test('the stock shape is never raced twice', () {
      final p = Profile(
        id: 'p1',
        name: 'Node 1',
        protocol: Protocol.vless,
        address: 'a.example.com',
        port: 443,
        uuidOrPassword: '00000000-0000-0000-0000-000000000001',
        network: 'tcp',
        security: 'tls',
        sni: 'cdn.example.com',
      );
      final candidates = methodRaceCandidates(p);
      expect(
        candidates.where((c) => c.id == 's0'),
        hasLength(lessThanOrEqualTo(1)),
      );
    });
  });

  group('Build 2181 (F7): SPEC 019 slot hash', () {
    test('FNV-64a matches the known vector', () {
      // FNV-64a("a") = 0xaf63dc4c8601ec8c.
      expect(fnv64aHash('a'), -5808556873153909620);
      expect(fnv64aHash(''), -3750763034362895579);
    });

    test('slotForKey is deterministic and inside the pool', () {
      for (final key in [
        'example.com',
        'google.com',
        'telegram.org',
        'youtube.com',
      ]) {
        final slot = slotForKey(key, 3);
        expect(slot, greaterThanOrEqualTo(0));
        expect(slot, lessThan(3));
        expect(slotForKey(key, 3), slot);
      }
      // Pinned spread (computed from the hash, not from
      // luck): the keys do not all land on one slot.
      expect(slotForKey('example.com', 3), 2);
      expect(slotForKey('google.com', 3), 0);
      expect(
        {
          slotForKey('example.com', 3),
          slotForKey('google.com', 3),
          slotForKey('telegram.org', 3),
          slotForKey('youtube.com', 3),
        }.length,
        greaterThan(1),
      );
    });

    test('an unassigned sticky key is homed on its slot', () {
      final pool = _pool();
      pool.recordProbe('a', success: true, latencyMs: 50, nowMs: 0);
      pool.recordProbe('b', success: true, latencyMs: 80, nowMs: 0);
      // example.com hashes to slot 2 of [a, b] — out of
      // range for 2 slots, so it lands on slot 0 ('a');
      // google.com lands on slot 1 ('b'). Both stick.
      final first = pool.select(stickyKey: 'example.com', nowMs: 1);
      expect(first, 'a');
      expect(pool.select(stickyKey: 'example.com', nowMs: 2), 'a');
      expect(pool.snapshot(nowMs: 2).stickyAssignments['example.com'], 'a');
      final other = pool.select(stickyKey: 'google.com', nowMs: 2);
      expect(other, 'b');
    });

    test('a quarantined slot is held by its reserve at the same index', () {
      final pool = _pool();
      pool.recordProbe('a', success: true, latencyMs: 40, nowMs: 0);
      pool.recordProbe('b', success: true, latencyMs: 90, nowMs: 0);
      pool.recordProbe('r', success: true, latencyMs: 60, nowMs: 0);
      for (var i = 0; i < 3; i++) {
        pool.recordProbe('a', success: false, nowMs: 1000 + i * 1000);
      }
      final snap = pool.snapshot(nowMs: 4000);
      // Slot 0 was 'a'; the reserve takes that exact slot.
      expect(snap.slotNodes, ['r', 'b']);
      expect(snap.slotNodes.length, 2);
      // The other slot never moved.
      expect(snap.slotNodes[1], 'b');
    });

    test('stranded keys move to a proved-live replacement, else best live', () {
      final pool = _pool();
      pool.recordProbe('a', success: true, latencyMs: 40, nowMs: 0);
      pool.recordProbe('b', success: true, latencyMs: 90, nowMs: 0);
      pool.recordProbe('r', success: true, latencyMs: 60, nowMs: 0);
      pool.assignSticky('example.com', 'a');
      for (var i = 0; i < 3; i++) {
        pool.recordProbe('a', success: false, nowMs: 1000 + i * 1000);
      }
      final snap = pool.snapshot(nowMs: 4000);
      // 'r' proved live, so it takes the stranded key at
      // 'a's slot — not the lowest-latency live node.
      expect(snap.stickyAssignments['example.com'], 'r');
      expect(snap.stickyMoves, hasLength(1));
      expect(snap.stickyMoves.single.toNodeId, 'r');
    });

    test('an unprobed reserve does not take stranded keys yet', () {
      final pool = _pool();
      pool.recordProbe('a', success: true, latencyMs: 40, nowMs: 0);
      pool.recordProbe('b', success: true, latencyMs: 90, nowMs: 0);
      pool.assignSticky('example.com', 'a');
      for (var i = 0; i < 3; i++) {
        pool.recordProbe('a', success: false, nowMs: 1000 + i * 1000);
      }
      final snap = pool.snapshot(nowMs: 4000);
      // 'r' never probed: the key goes to the best live
      // node ('b'), the pre-2181 behaviour — pinned by
      // build2159_c6_test.dart and preserved here.
      expect(snap.stickyAssignments['example.com'], 'b');
      // The slot table still shows the replacement.
      expect(snap.slotNodes, ['r', 'b']);
    });

    test('a recovered node retakes its own slot', () {
      final pool = _pool();
      pool.recordProbe('a', success: true, latencyMs: 40, nowMs: 0);
      pool.recordProbe('b', success: true, latencyMs: 90, nowMs: 0);
      for (var i = 0; i < 3; i++) {
        pool.recordProbe('a', success: false, nowMs: 1000 + i * 1000);
      }
      expect(pool.snapshot(nowMs: 4000).slotNodes, ['r', 'b']);
      pool.recordProbe('a', success: true, latencyMs: 45, nowMs: 5000);
      expect(pool.snapshot(nowMs: 5000).slotNodes, ['a', 'b']);
    });
  });

  group('Build 2181 (F8): dynamic selection verification pins', () {
    test('a profile with no success is never chosen', () {
      final pick = selectDynamically([
        ProfileDelayHistory(
          profileId: 'dead',
          profileName: 'Dead',
          protocol: 'vless',
          engine: 'xray',
          outcomes: const [
            DelayOutcome(delayMs: -1, failed: true, atMs: 1000),
            DelayOutcome(delayMs: -1, failed: true, atMs: 2000),
          ],
        ),
        ProfileDelayHistory(
          profileId: 'live',
          profileName: 'Live',
          protocol: 'vless',
          engine: 'xray',
          outcomes: const [
            DelayOutcome(delayMs: 120, failed: false, atMs: 1000),
          ],
        ),
      ]);
      expect(pick.chosen?.profileId, 'live');
    });

    test('no outcomes anywhere: no choice, and the reason says to test', () {
      final pick = selectDynamically([
        ProfileDelayHistory(
          profileId: 'a',
          profileName: 'A',
          protocol: 'vless',
          engine: 'xray',
          outcomes: const [],
        ),
      ]);
      expect(pick.chosen, isNull);
      expect(pick.reason, contains('delay test'));
    });

    test('every profile failed: no choice', () {
      final pick = selectDynamically([
        ProfileDelayHistory(
          profileId: 'a',
          profileName: 'A',
          protocol: 'vless',
          engine: 'xray',
          outcomes: const [
            DelayOutcome(delayMs: -1, failed: true, atMs: 1000),
          ],
        ),
      ]);
      expect(pick.chosen, isNull);
    });
  });

  group('Build 2181 (F6): leak-warning verdict boundary', () {
    test('exit equals baseline on a public server: leak', () {
      expect(
        XrayController.leakVerdict2161(
          tunnelExitIp: '203.0.113.7',
          directBaselineIp: '203.0.113.7',
          profileAddress: '185.60.1.2',
        ),
        isTrue,
      );
    });

    test('exit equals baseline on a LAN server: expected, not a leak', () {
      expect(
        XrayController.leakVerdict2161(
          tunnelExitIp: '192.168.1.10',
          directBaselineIp: '192.168.1.10',
          profileAddress: '192.168.1.10',
        ),
        isFalse,
      );
    });

    test('exit differs from baseline: no leak', () {
      expect(
        XrayController.leakVerdict2161(
          tunnelExitIp: '203.0.113.8',
          directBaselineIp: '203.0.113.7',
          profileAddress: '185.60.1.2',
        ),
        isFalse,
      );
    });
  });
}
