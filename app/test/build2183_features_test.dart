// Build 2183 — the 10 owner-ordered features.
//
// What is pinned here: the pure halves of the new
// features, and the OFF defaults of every new gate.
// Nothing here claims a device behaviour — the delta
// download over a real feed, the MTU walk against a real
// endpoint, the freeze on a live session, the pipeline's
// delay tests, and the sandbox/conflict native sides are
// the owner's phone's verdicts (listed UNTESTED in the
// delivery report where they apply).
//
// Features already shipped by earlier builds are pinned
// by their existing behaviour, not rebuilt: the DPI Lab
// (per-network memory), the sandbox test, auto-reconnect,
// conflict warnings, and Auto MTU discovery on the live
// connect path. The new work in this build is: (1) delta
// updates, (3) the freeze finding + lowered-MTU retry,
// (7) the subscription pipeline, (8) the per-profile
// fingerprint picker choices.

import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/app_settings.dart';
import 'package:firefox_vpn/ui/ember/ember_updater.dart';
import 'package:firefox_vpn/xray/conflict_check.dart';
import 'package:firefox_vpn/xray/delta_update.dart';
import 'package:firefox_vpn/xray/dpi_lab.dart';
import 'package:firefox_vpn/xray/iran_features_2147.dart';
import 'package:firefox_vpn/xray/link_parser.dart';
import 'package:firefox_vpn/xray/reconnect_policy.dart';
import 'package:firefox_vpn/xray/sandbox_test.dart';
import 'package:firefox_vpn/xray/session_freeze.dart';
import 'package:firefox_vpn/xray/sha256.dart';
import 'package:firefox_vpn/xray/sub_pipeline.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

String _sha256Hex(List<int> bytes) => (Sha256()..add(bytes)).hex();

Profile _profile({
  String id = 'p1',
  String name = 'n1',
  int delayMs = -1,
  bool delayFailed = false,
  bool starred = false,
  String address = 'a.example.net',
  int port = 443,
}) => Profile(
  id: id,
  protocol: Protocol.vless,
  name: name,
  address: address,
  port: port,
  uuidOrPassword: '00000000-0000-4000-8000-000000000000',
  network: 'tcp',
  security: 'tls',
  delayMs: delayMs,
  delayFailed: delayFailed,
  starred: starred,
);

void main() {
  group('build 2183 — every new gate defaults OFF', () {
    test('XraySettings gates default off', () {
      final s = XraySettings();
      expect(s.autoMtu, isFalse);
      expect(s.dpiLabEnabled, isFalse);
      expect(s.autoReconnect, isFalse);
      expect(s.conflictWarningsEnabled, isFalse);
      expect(s.subPipelineEnabled, isFalse);
      expect(s.rotateTlsFingerprint, isFalse);
      expect(s.stallWatchdog, isFalse);
    });

    test('AppSettings delta updates default off', () async {
      final dir = Directory.systemTemp.createTempSync('b2183_');
      addTearDown(() => dir.deleteSync(recursive: true));
      final s = await AppSettings.load(dir.path);
      expect(s.deltaUpdatesEnabled, isFalse);
    });

    test('subPipelineEnabled persists through toJson/fromJson', () {
      final s = XraySettings()..subPipelineEnabled = true;
      final back = XraySettings.fromJson(s.toJson());
      expect(back.subPipelineEnabled, isTrue);
      expect(XraySettings.fromJson(XraySettings().toJson()).subPipelineEnabled, isFalse);
    });
  });

  group('build 2183 feature 1 — delta updates', () {
    test('build/apply round-trips, including a longer target', () {
      final base = Uint8List.fromList(
        List<int>.generate(10000, (i) => i % 251),
      );
      final target = Uint8List.fromList(base);
      for (var i = 100; i < 200; i++) {
        target[i] = 255 - target[i];
      }
      // A small tail past the base, inside one block.
      final grown = Uint8List(10200)..setAll(0, target);
      for (var i = 10000; i < 10200; i++) {
        grown[i] = i % 97;
      }
      final delta = buildEmberDelta(base, grown);
      // The delta is far smaller than the whole target.
      expect(delta.length, lessThan(grown.length));
      final patched = applyEmberDelta(base, delta);
      expect(patched, isNotNull);
      expect(patched!.length, grown.length);
      expect(patched, grown);
    });

    test('a tampered delta, a wrong base, or a truncated delta fails', () {
      final base = Uint8List.fromList(
        List<int>.generate(9000, (i) => i % 113),
      );
      final target = Uint8List.fromList(base)..[500] = 42;
      final delta = buildEmberDelta(base, target);
      final tampered = Uint8List.fromList(delta)
        ..[delta.length - 1] = delta.last ^ 0xff;
      expect(applyEmberDelta(base, tampered), isNull);
      // A base that differs OUTSIDE the patched chunks can
      // never verify: the chunk (bytes 0..4095) overwrites
      // a difference inside it, so the wrong base must
      // differ past the chunk.
      final otherBase = Uint8List.fromList(base)..[8000] = 43;
      expect(applyEmberDelta(otherBase, delta), isNull);
      expect(
        applyEmberDelta(base, delta.sublist(0, delta.length - 5)),
        isNull,
      );
      expect(applyEmberDelta(base, Uint8List.fromList([1, 2, 3])), isNull);
    });

    test('verifyPatchedApk needs the feed size AND digest', () {
      final bytes = Uint8List.fromList([9, 8, 7, 6, 5]);
      final digest = _sha256Hex(bytes);
      expect(
        verifyPatchedApk(
          bytes,
          expectedSize: bytes.length,
          expectedDigest: digest,
        ),
        isTrue,
      );
      expect(
        verifyPatchedApk(
          bytes,
          expectedSize: bytes.length + 1,
          expectedDigest: digest,
        ),
        isFalse,
      );
      expect(
        verifyPatchedApk(
          bytes,
          expectedSize: bytes.length,
          expectedDigest: 'ff${digest.substring(2)}',
        ),
        isFalse,
      );
      // No digest published: refused, never "verified".
      expect(
        verifyPatchedApk(
          bytes,
          expectedSize: bytes.length,
          expectedDigest: '',
        ),
        isFalse,
      );
    });

    test('the delta asset is picked by name; no delta means fallback', () {
      expect(isEmberDeltaAssetName('RalysndEmber2-v2182-to-v2183.delta'), isTrue);
      expect(isEmberDeltaAssetName('RalysndEmber2.apk'), isFalse);
      expect(isEmberDeltaAssetName('Other-v1.delta'), isFalse);
      final assets = [
        {
          'name': 'RalysndEmber2.apk',
          'browser_download_url': 'https://github.com/x/y.apk',
          'size': 100,
        },
        {
          'name': 'RalysndEmber2-v2182-to-v2183.delta',
          'browser_download_url':
              'https://github.com/Mojdee12/ralysnd-ember/releases/download/v2183/RalysndEmber2-v2182-to-v2183.delta',
          'size': 1234,
          'digest': 'sha256:abcdef',
        },
      ];
      final picked = pickEmberDeltaAsset(assets, currentBuild: 2182);
      expect(picked, isNotNull);
      expect(picked!.size, 1234);
      expect(picked.digest, 'abcdef');
      expect(
        pickEmberDeltaAsset([assets.first], currentBuild: 2182),
        isNull,
      );
      expect(pickEmberDeltaAsset([], currentBuild: 2182), isNull);
    });

    test('parseLatestRelease carries the delta asset', () {
      final release = parseLatestRelease({
        'tag_name': 'v2183',
        'name': 'Build 2183',
        'body': '',
        'assets': [
          {
            'name': 'RalysndEmber2.apk',
            'browser_download_url':
                'https://github.com/Mojdee12/ralysnd-ember/releases/download/v2183/RalysndEmber2.apk',
            'size': 100,
            'digest': 'sha256:aaaa',
          },
          {
            'name': 'RalysndEmber2-v2182-to-v2183.delta',
            'browser_download_url':
                'https://github.com/Mojdee12/ralysnd-ember/releases/download/v2183/RalysndEmber2-v2182-to-v2183.delta',
            'size': 10,
            'digest': 'sha256:bbbb',
          },
        ],
      }, currentBuild: 2182);
      expect(release, isNotNull);
      expect(release!.deltaUrl, contains('.delta'));
      expect(release.deltaSize, 10);
      expect(release.deltaDigest, 'bbbb');
      final noDelta = parseLatestRelease({
        'tag_name': 'v2183',
        'name': 'Build 2183',
        'body': '',
        'assets': [
          {
            'name': 'RalysndEmber2.apk',
            'browser_download_url':
                'https://github.com/Mojdee12/ralysnd-ember/releases/download/v2183/RalysndEmber2.apk',
            'size': 100,
          },
        ],
      });
      expect(noDelta, isNotNull);
      expect(noDelta!.deltaUrl, isEmpty);
    });

    test('delta URLs obey the same repo-shape rule as APK URLs', () {
      expect(
        emberUpdateDeltaUrlAllowed(
          'https://github.com/Mojdee12/ralysnd-ember/releases/download/v2183/RalysndEmber2-v2182-to-v2183.delta',
        ),
        isTrue,
      );
      expect(
        emberUpdateDeltaUrlAllowed(
          'https://github.com/Mojdee12/ralysnd-ember/releases/download/v2183/RalysndEmber2.apk',
        ),
        isFalse,
      );
      expect(
        emberUpdateDeltaUrlAllowed(
          'https://github.com/other/repo/releases/download/v1/x.delta',
        ),
        isFalse,
      );
      expect(emberUpdateDeltaUrlAllowed('http://github.com/x.delta'), isFalse);
    });
  });

  group('build 2183 feature 2 — DPI Lab / Strategy Lab', () {
    test('a win is remembered per network and never leaks to another', () {
      final now = DateTime.now().millisecondsSinceEpoch;
      final memory = DpiLabMemory({
        'net-a': DpiLabWin(
          candidateId: 'af-f12',
          profileId: 'p1',
          profileName: 'n1',
          ms: 120,
          exitCountry: 'NL',
          verifiedMs: now,
          classKey: 'vless-tls',
        ),
      });
      expect(memory.lookup('net-a', nowMs: now), isNotNull);
      expect(memory.lookup('net-b', nowMs: now), isNull);
      expect(memory.lookup('', nowMs: now), isNull);
    });

    test('the Lab itself is gated off by default', () {
      expect(XraySettings().dpiLabEnabled, isFalse);
    });
  });

  group('build 2183 feature 3 — guided diagnostics: freeze finding', () {
    test('uplink up + downlink flat for 6 s is a freeze with seconds', () {
      final finding = diagnoseSessionFreeze(
        connectedAtMs: 100000,
        // Build 2183 (W-REVIEWFIX M-2): the finding reports
        // the FREEZE POINT (the downlink went flat at
        // 106000, 6 s into the session) — not the session
        // age at detection (12 s), which was the old bug.
        stallSinceMs: 106000,
        uplinkAdvanced: true,
        downlinkFlat: true,
        stallSeconds: 6,
        currentMtu: 1500,
      );
      expect(finding, isNotNull);
      expect(finding!.frozeAfterSeconds, 6);
      expect(finding.title, 'Session froze after 6 s');
      expect(finding.loweredMtu, 1472);
      expect(finding.detail, contains('1472'));
      expect(finding.detail, contains('MTU black-hole'));
    });

    test('idle, flowing, or short stalls are not freezes', () {
      SessionFreezeFinding? call({
        bool up = true,
        bool downFlat = true,
        int stall = 6,
      }) => diagnoseSessionFreeze(
        connectedAtMs: 0,
        stallSinceMs: 54000,
        uplinkAdvanced: up,
        downlinkFlat: downFlat,
        stallSeconds: stall,
        currentMtu: 1500,
      );
      expect(call(up: false), isNull); // idle tunnel, not a freeze
      expect(call(downFlat: false), isNull); // downlink flowing
      expect(call(stall: 5), isNull); // still settling
    });

    test('loweredMtuFor walks the discovery candidates down', () {
      expect(loweredMtuFor(1500), 1472);
      expect(loweredMtuFor(1472), 1400);
      expect(loweredMtuFor(1400), 1380);
      expect(loweredMtuFor(1380), 1280);
      expect(loweredMtuFor(1280), 1280); // floor stays
      expect(loweredMtuFor(1450), 1400); // unknown value steps down
      expect(loweredMtuFor(9000), 1500);
    });
  });

  group('build 2183 feature 4 — automatic path MTU discovery', () {
    test('the walk picks the first answering size, largest first', () {
      expect(pickMtuFromWalk([true, false, false, false, false]), 1500);
      expect(pickMtuFromWalk([false, true, false, false, false]), 1472);
      expect(pickMtuFromWalk([false, false, false, false, true]), 1280);
      expect(pickMtuFromWalk([false, false, false, false, false]), isNull);
    });

    test('the candidates are the black-hole walk, 1500 down to 1280', () {
      expect(kMtuWalkCandidates, [1500, 1472, 1400, 1380, 1280]);
    });
  });

  group('build 2183 feature 5 — sandbox config test', () {
    test('works / unstable / failed grade the hold probes', () {
      const works = SandboxTestResult(
        ok: true,
        delayMs: 100,
        p0: 100,
        p1: 110,
        p2: 120,
        held: true,
        exitIp: '1.2.3.4',
        countryCode: 'NL',
        country: 'Netherlands',
        error: '',
      );
      expect(works.verdict, SandboxVerdict.works);
      expect(works.heldProbes, 3);
      final unstable = SandboxTestResult(
        ok: true,
        delayMs: 100,
        p0: 100,
        p1: -1,
        p2: -1,
        held: false,
        exitIp: '',
        countryCode: '',
        country: '',
        error: '',
      );
      expect(unstable.verdict, SandboxVerdict.unstable);
      expect(unstable.heldProbes, 1);
      expect(
        SandboxTestResult.failed('no free port').verdict,
        SandboxVerdict.failed,
      );
    });
  });

  group('build 2183 feature 6 — auto-reconnect', () {
    test('the delay doubles per attempt and caps at 80 s', () {
      expect(reconnectDelayForAttempt(baseSeconds: 10, attempt: 1), 10);
      expect(reconnectDelayForAttempt(baseSeconds: 10, attempt: 2), 20);
      expect(reconnectDelayForAttempt(baseSeconds: 10, attempt: 3), 40);
      expect(reconnectDelayForAttempt(baseSeconds: 10, attempt: 4), 80);
      expect(reconnectDelayForAttempt(baseSeconds: 10, attempt: 9), 80);
    });

    test('a manual disconnect is never a failure to retry', () {
      // sessionExpected false = the user disconnected on purpose.
      expect(
        shouldAutoReconnect(
          sessionExpected: false,
          enabled: true,
          attemptsMade: 0,
          maxAttempts: 5,
        ),
        isFalse,
      );
      expect(
        shouldAutoReconnect(
          sessionExpected: true,
          enabled: true,
          attemptsMade: 0,
          maxAttempts: 5,
        ),
        isTrue,
      );
      expect(
        shouldAutoReconnect(
          sessionExpected: true,
          enabled: true,
          attemptsMade: 5,
          maxAttempts: 5,
        ),
        isFalse,
      );
      expect(
        shouldAutoReconnect(
          sessionExpected: true,
          enabled: false,
          attemptsMade: 0,
          maxAttempts: 5,
        ),
        isFalse,
      );
    });

    test('the waiting text says traffic is blocked with the kill switch', () {
      expect(
        reconnectWaitingText(attempt: 1, maxAttempts: 5, secondsLeft: 10),
        contains('reconnecting in 10s'),
      );
      expect(
        reconnectWaitingText(
          attempt: 1,
          maxAttempts: 5,
          secondsLeft: 10,
          blocked: true,
        ),
        contains('traffic is blocked'),
      );
      expect(
        reconnectGaveUpText(maxAttempts: 5, blocked: true),
        contains('Traffic stays blocked until you disconnect'),
      );
    });
  });

  group('build 2183 feature 7 — subscription update pipeline', () {
    test('dedupe keeps the first copy and counts the rest', () {
      final a = _profile(id: 'a', name: 'same');
      final b = _profile(id: 'b', name: 'same');
      final c = _profile(id: 'c', name: 'other', address: 'b.example.net');
      final result = dedupeProfiles([a, b, c]);
      expect(result.kept.map((p) => p.id), ['a', 'c']);
      expect(result.removed.map((p) => p.id), ['b']);
    });

    test('sort puts fastest first and untested last', () {
      final sorted = sortProfilesByDelay([
        _profile(id: 'slow', delayMs: 900),
        _profile(id: 'untested', delayMs: -1),
        _profile(id: 'fast', delayMs: 40),
      ]);
      expect(sorted.map((p) => p.id), ['fast', 'slow', 'untested']);
    });

    test('dead excludes starred profiles and profiles never tested', () {
      final dead = _profile(id: 'dead', delayMs: -1, delayFailed: true);
      final starredDead = _profile(
        id: 'starred',
        delayMs: -1,
        delayFailed: true,
        starred: true,
      );
      final staleDead = _profile(id: 'stale', delayMs: -1, delayFailed: true);
      final picked = deadProfiles(
        [dead, starredDead, staleDead],
        testedIds: {'dead', 'starred'},
        // Build 2184 (Low 2): deletion needs the
        // confirmation retest to have failed too.
        confirmedDeadIds: {'dead', 'starred', 'stale'}
      );
      expect(picked.map((p) => p.id), ['dead']);
    });

    test('the plan dedupes, drops dead, sorts, and reports once', () {
      final a = _profile(id: 'a', delayMs: 300, address: 'a1.example.net');
      final aCopy = _profile(
        id: 'a2',
        delayMs: 300,
        address: 'a1.example.net',
      );
      final dead = _profile(
        id: 'd',
        delayMs: -1,
        delayFailed: true,
        address: 'd.example.net',
      );
      final fast = _profile(id: 'f', delayMs: 50, address: 'f.example.net');
      final plan = planSubscriptionPipeline(
        [a, aCopy, dead, fast],
        testedIds: {'a', 'a2', 'd', 'f'},
        confirmedDeadIds: {'d'},
        confirmationRetests: 1,
        total: 4,
      );
      expect(plan.survivors.map((p) => p.id), ['f', 'a']);
      expect(plan.report.duplicatesRemoved, 1);
      expect(plan.report.deletedDead, 1);
      expect(plan.report.kept, 2);
      expect(plan.report.line, contains('tested 4'));
      expect(plan.report.line, contains('deleted 1 dead'));
      expect(plan.report.line, contains('removed 1 duplicate'));
      expect(plan.report.line, contains('sorted by delay'));
    });

    test('a capped run reports "tested N of M"', () {
      final profiles = [
        for (var i = 0; i < 5; i++)
          _profile(id: 'p$i', delayMs: 100 + i, address: 'p$i.example.net'),
      ];
      final plan = planSubscriptionPipeline(
        profiles,
        testedIds: {'p0', 'p1'},
        total: 500,
      );
      expect(plan.report.line, contains('tested 2 of 500'));
    });

    test('the pipeline report persists on the subscription', () {
      final sub = Subscription(id: 's1')
        ..lastPipelineReport = 'Update pipeline: tested 4, kept 2.';
      final back = Subscription.fromJson(sub.toJson());
      expect(back.lastPipelineReport, sub.lastPipelineReport);
      expect(Subscription(id: 's2').lastPipelineReport, isEmpty);
    });
  });

  group('build 2183 feature 8 — per-profile TLS/uTLS fingerprint', () {
    test('the choices are Chrome / Firefox / Safari / Edge', () {
      expect(
        tlsFingerprintChoices,
        ['chrome', 'firefox', 'safari', 'edge'],
      );
    });

    test('a share link preserves fp=edge on import', () {
      final parsed = parseLinks(
        'vless://00000000-0000-4000-8000-000000000000@nl1.example.net:443'
        '?security=tls&fp=edge&sni=nl1.example.net#EdgeNode',
      );
      expect(parsed, hasLength(1));
      expect(parsed.first.fingerprint, 'edge');
    });

    test('a share link preserves fp=firefox on import', () {
      final parsed = parseLinks(
        'vless://00000000-0000-4000-8000-000000000000@nl1.example.net:443'
        '?security=reality&fp=firefox&pbk=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&sni=nl1.example.net#FxNode',
      );
      expect(parsed, hasLength(1));
      expect(parsed.first.fingerprint, 'firefox');
    });

    test('the explicit fingerprint always wins over rotation', () {
      final p = _profile()..fingerprint = 'edge';
      final settings = XraySettings()..rotateTlsFingerprint = true;
      expect(
        effectiveFingerprint(p, settings, rotationIndex: 1),
        'edge',
      );
    });
  });

  group('build 2183 feature 9 — conflict / interference warnings', () {
    test('no facts means no warnings', () {
      expect(detectConflicts(ConflictFacts.empty), isEmpty);
      expect(hasConflict(ConflictFacts.empty), isFalse);
    });

    test('an always-on VPN and a filtering app both warn', () {
      final warnings = detectConflicts(
        const ConflictFacts(alwaysOnVpnEnabled: true),
      );
      expect(warnings, isNotEmpty);
      expect(
        warnings.map((w) => w.kind),
        contains(ConflictKind.alwaysOnVpn),
      );
      final filtered = detectConflicts(
        const ConflictFacts(
          installedPackages: {'com.adguard.android'},
        ),
      );
      expect(filtered, isNotEmpty);
    });

    test('the gate defaults off', () {
      expect(XraySettings().conflictWarningsEnabled, isFalse);
    });
  });
}
