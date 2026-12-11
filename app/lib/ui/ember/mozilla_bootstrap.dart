/// Mozilla bootstrap (build 2034): the serverless answer to the
/// Guardian HTTP 451 region block, after Kumiho's Prepare pattern.
///
/// When the core has no stored, still-valid Guardian pass, the
/// connect flow runs ONE handoff first: a donor engine the user
/// picked (Psiphon / a V2Ray config / the WARP profile) connects,
/// the core fetches a fresh pass through that engine's local
/// SOCKS (plus the server list, inside the same window), the pass
/// is persisted by the core, the donor stops, and Mozilla then
/// connects directly on the stored pass. The Cloudflare Worker
/// relay is the fifth choice: no engine involved, the core's
/// prepare call rides the relay instead. Nothing here routes
/// tunnel traffic — only the control-plane handoff.

import 'dart:async';
import '../../l10n/app_localizations.dart';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../aether/aether_controller.dart';
import '../../aether/aether_platform.dart';
import '../../app_settings.dart';
import '../../core/android_core.dart';
import '../../core/core_api.dart';
import '../../core/core_controller.dart';
import '../../core/models.dart';
import '../../psiphon/psiphon_controller.dart';
import '../../psiphon/psiphon_platform.dart';
import '../../xray/xray_controller.dart';
import '../../xray/xray_models.dart';
import 'ember_theme.dart';
import 'map_widgets.dart';

/// The outcome of a bootstrap handoff attempt.
class BootstrapVerdict {
  const BootstrapVerdict.proceed() : message = null, cancelled = false;
  const BootstrapVerdict.cancelled() : message = null, cancelled = true;
  const BootstrapVerdict.failed(this.message) : cancelled = false;

  /// Why the handoff failed; null when it did not.
  final String? message;
  final bool cancelled;

  bool get proceed => message == null && !cancelled;
}

/// Owns the bootstrap donor choice's runtime: the handoff dance
/// before a Mozilla connect, and the relay credential save. The
/// choice itself persists in [AppSettings.mozillaBootstrap].
class MozillaBootstrap extends ChangeNotifier {
  MozillaBootstrap({
    required this.core,
    required this.settings,
    required this.psiphon,
    required this.xray,
    required this.warp,
  });

  final CoreController core;
  final AppSettings settings;
  final PsiphonController psiphon;
  final XrayController xray;
  final AetherController warp;

  bool busy = false;
  String busyLabel = '';
  int _generation = 0;

  String get donor => settings.mozillaBootstrap;

  void setDonor(String choice) {
    settings.update(mozillaBootstrap: choice);
    notifyListeners();
  }

  static String donorName(String choice, [AppLocalizations? l]) =>
      switch (choice) {
        'psiphon' => l?.emberPsiphonPagesPsiphon ?? 'Psiphon',
        'v2ray' => l?.emberServersV2ray ?? 'V2Ray',
        'warp' => 'WARP',
        'relay' =>
          l?.emberMozillaBootstrapCloudflareRelay ?? 'Cloudflare relay',
        'shared' =>
          l?.emberMozillaBootstrapSharedRelay ?? 'Shared relay',
        _ => l?.emberMozillaBootstrapOff ?? 'Off',
      };

  /// Whether the core's shared-relay pool is armed for
  /// [donor] — only the 'shared' choice arms it. Pure, so
  /// tests pin every donor (build 2181 FIX, review M1): a
  /// user who tries 'shared' once and then switches donors
  /// must not keep the pool armed in core config for every
  /// later connect. The manifest URLs are empty today so
  /// the pool is inert, but the flag goes live the moment
  /// a manifest host is chosen.
  static bool sharedRelayEnabledForDonor(String donor) =>
      donor == 'shared';

  /// The SecretStore vault key for the relay key (build 2181).
  /// The key lives here and in the core's memory only — never in
  /// AppSettings, never in a file, never in chat.
  static const relayKeyVaultKey = 'mozilla_relay_key';

  /// The loopback SOCKS address of the chosen donor engine, or
  /// null for the choices that have none (off / relay).
  String? donorSocksAddress() => switch (donor) {
    'psiphon' => '127.0.0.1:${PsiphonPlatform.socksPort}',
    'v2ray' => '127.0.0.1:${xray.settings.socksPort}',
    'warp' => '127.0.0.1:${AetherPlatform.cfwarpSocksPort}',
    _ => null,
  };

  /// Build 2152: the connect-time freshness floor. A stored
  /// pass must have at least this much life left for a
  /// session to start on it without a handoff first.
  static const Duration freshPassMargin = Duration(minutes: 5);

  /// Whether a pass expiring at [passExpiresAt] (unix
  /// seconds) is fresh enough at [now] — it has at least
  /// [freshPassMargin] of life left. Pure, so tests can pin
  /// the boundary, and the ONE predicate both [passReady]
  /// (the gate) and [statusLine] (the copy) consult, so the
  /// two can never disagree.
  ///
  /// Build 2152: the floor rises from 60 s to 5 minutes.
  /// The core's renewal loop fires at exp − 2 min, so a
  /// session starting on a pass with less than that lead
  /// plus working room begins already inside (or barely
  /// ahead of) the renewal window, on a cold session whose
  /// renewal fetch is least likely to land in time.
  static bool passFreshEnough(int passExpiresAt, DateTime now) {
    return passExpiresAt * 1000 >=
        now.millisecondsSinceEpoch + freshPassMargin.inMilliseconds;
  }

  /// Whether the core holds a stored pass with at least
  /// [freshPassMargin] of life — the connect then needs no
  /// handoff. (Up to build 2151 the floor was a minute;
  /// build 2152 raises it to 5 minutes — see
  /// [passFreshEnough].)
  bool get passReady =>
      passFreshEnough(core.status?.passExpiresAt ?? 0, DateTime.now());

  /// The honest status line for the Mozilla page, composed from
  /// the donor choice and the core's pass state. Pure, so tests
  /// can pin every branch.
  static String statusLine({
    required String donor,
    required bool connected,
    required bool busy,
    required String busyLabel,
    required int passExpiresAt,
    required DateTime now,
    AppLocalizations? l,
  }) {
    if (busy) return busyLabel;
    if (connected) return l?.emberMozillaBootstrapDirect ?? 'Direct';
    // Build 2098 (post-2097 audit L25): the SAME freshness
    // threshold passReady enforces — the line used to say
    // 'Pass ready' for any not-yet-expired pass, including
    // one with seconds left that the next connect would
    // still bootstrap for. Below the threshold the line
    // names the coming bootstrap, like the expired case.
    // Build 2152: both sides now consult the one shared
    // predicate, [passFreshEnough], whose floor is 5
    // minutes (it was a minute when the 2098 note was
    // written) — the gate and this copy still cannot
    // disagree, because there is only one threshold left
    // in the file.
    if (passFreshEnough(passExpiresAt, now)) {
      return l?.emberMozillaBootstrapPassReady ?? 'Pass ready';
    }
    return switch (donor) {
      'off' => l?.emberMozillaBootstrapDirect ?? 'Direct',
      'relay' =>
        l?.emberMozillaBootstrapBootstrapViaCloudflareRelay ??
        'Bootstrap via Cloudflare relay on next connect',
      // Build 2183 (F1): the shared pool's manifest is EMPTY
      // by design (auto_relay.go:26-30) — picking 'shared'
      // arms a pool with zero nodes, so the line must say no
      // relay host is configured instead of promising a
      // handoff through a pool that cannot carry one. No host
      // is invented here; the settings toggle carries the
      // same note (emberMozillaBootstrapSharedRelaySub).
      'shared' =>
        l?.emberMozillaBootstrapSharedRelayNoHost ??
        'Shared relay: no relay host configured — the pool has no nodes yet.',
      _ =>
        l?.emberMozillaBootstrapBootstrapViaOnNext(donorName(donor, l)) ??
        'Bootstrap via ${donorName(donor)} on next connect',
    };
  }

  /// Aborts an in-flight handoff (the user switched engines): the
  /// donor is stopped by the handoff's own cleanup.
  void cancel() {
    _generation++;
  }

  /// True while [prepareIfNeeded] is starting its donor engine.
  bool _startingDonor = false;
  bool get startingDonor => _startingDonor;

  /// A stop cascade — an engine's stopOtherEngine hook, routed
  /// through the shell's _stopMozilla — must not cancel a
  /// prepare whose OWN donor start triggered the cascade: the
  /// donor's connect stops "the other engines" first, and one
  /// of those stops is Mozilla itself (build 2098 verification
  /// V-1: with a plain cancel() on that path, every
  /// engine-donor bootstrap aborted itself at the post-donor
  /// generation check, the finally tore the donor down, and
  /// Mozilla silently never connected — a path that worked in
  /// 2097). Genuine user stops do not travel this path: the
  /// chip switch, the mode disconnect and the shortcut/deep-
  /// link handlers all call [cancel] directly.
  ///
  /// Build 2098 (verification, iteration 2): the exemption
  /// is keyed to the SOURCE, because the first version —
  /// "any cascade during the donor start is the donor's
  /// own" — also swallowed genuine starts that reach
  /// Mozilla only through a hook: an Xray auto-reconnect
  /// firing during the donor start, or a page-direct connect
  /// during a standalone Prepare. Those come from a
  /// DIFFERENT engine than the donor and must cancel.
  /// [fromEngine] is the connecting engine's key ('v2ray',
  /// 'psiphon', 'warp', …), or null for a non-hook caller,
  /// which always cancels.
  void cancelFromCascade(String? fromEngine) {
    if (_startingDonor && fromEngine != null && fromEngine == donor) {
      return;
    }
    cancel();
  }

  /// Runs the handoff when the chosen bootstrap needs one.
  /// Returns proceed when Mozilla may connect (pass already
  /// stored, bootstrap off, or the handoff just stored a pass).
  ///
  /// Build 2152: [force] skips the freshness gate, so a
  /// manual Prepare (the card's "Prepare now", the Settings
  /// Guardian-pass row — both of whose copy already promises
  /// a refresh) re-fetches even while the stored pass is
  /// still fresh. The connect toggle keeps the default
  /// gated call. Donor 'off' still returns proceed at once
  /// even with [force]: there is no route to force through.
  Future<BootstrapVerdict> prepareIfNeeded({bool force = false, AppLocalizations? l}) async {
    if (donor == 'off' || (!force && passReady)) {
      return const BootstrapVerdict.proceed();
    }
    final gen = ++_generation;
    busy = true;
    busyLabel = l?.emberMozillaBootstrapBootstrapVia(donorName(donor, l)) ?? 'Bootstrap via ${donorName(donor)}…';
    notifyListeners();
    try {
      if (donor == 'relay') {
        // The core forgets the key on restart — re-push the
        // vault key before the relay is needed (build 2181).
        await pushRelayKey();
        await core.call((api) => api.prepareBootstrapRelay());
        // Build 2098 (post-2097 audit M3): the donor branch
        // below checks the generation after every await; the
        // relay branch checked none, so a cancel/stop landing
        // during relay preparation still reported proceed
        // and the Mozilla connect continued.
        if (gen != _generation) return const BootstrapVerdict.cancelled();
        return const BootstrapVerdict.proceed();
      }
      // Build 2181 (F1): the shared relay choice — no donor
      // engine, no handoff. The core's own fallback + region
      // recovery fetch the pass (through the shared pool when
      // it is on, else the doubled-path direct retry); the
      // choice turns the pool on for this handoff, so the
      // connect does what the card promised. A failed write
      // fails the handoff with a plain sentence.
      //
      // Build 2181 FIX (review M1): the flag is written on
      // EVERY donor choice reaching this point, not only
      // 'shared' — every other donor writes false, so a
      // user who tried 'shared' once does not keep the pool
      // armed after switching donors. 'relay' returned
      // above and 'off' at the top, so the donors landing
      // here are 'shared' and the donor engines.
      try {
        await core.editSettings((config) {
          final network = config['network'];
          if (network is Map<String, Object?>) {
            network['shared_relay_enabled'] =
                sharedRelayEnabledForDonor(donor);
          }
        });
      } catch (_) {
        return BootstrapVerdict.failed(
          donor == 'shared'
              ? (l?.emberMozillaBootstrapSharedRelayCouldNot ??
                  'The shared relay could not be turned on.')
              : (l?.emberMozillaBootstrapBootstrapFailed ??
                  'Bootstrap failed.'),
        );
      }
      if (gen != _generation) return const BootstrapVerdict.cancelled();
      if (donor == 'shared') return const BootstrapVerdict.proceed();
      try {
        final startError = await _startDonor(l);
        if (gen != _generation) return const BootstrapVerdict.cancelled();
        if (startError != null) return BootstrapVerdict.failed(startError);
        final up = await _waitForDonor(gen);
        if (gen != _generation) return const BootstrapVerdict.cancelled();
        if (!up) {
          return BootstrapVerdict.failed(
            l?.emberMozillaBootstrapBootstrapViaTimedOut(donorName(donor, l)) ?? 'Bootstrap via ${donorName(donor)} timed out — the donor did not come up.',
          );
        }
        await core.call(
          (api) => api.prepareBootstrapSocks(donorSocksAddress()!),
        );
        if (gen != _generation) return const BootstrapVerdict.cancelled();
        return const BootstrapVerdict.proceed();
      } finally {
        await _stopDonor();
      }
    } on CoreApiException {
      // Build 2074 (audit item 6): a plain sentence — the core's
      // raw message stays out of the UI (it remains in the
      // core's own diagnostics).
      return BootstrapVerdict.failed(
        l?.emberMozillaBootstrapBootstrapViaFailed(donorName(donor, l)) ?? 'Bootstrap via ${donorName(donor)} failed.',
      );
    } catch (_) {
      return BootstrapVerdict.failed(
        l?.emberMozillaBootstrapBootstrapViaFailed(donorName(donor, l)) ?? 'Bootstrap via ${donorName(donor)} failed.',
      );
    } finally {
      busy = false;
      busyLabel = '';
      notifyListeners();
    }
  }

  Future<String?> _startDonor(AppLocalizations? l) async {
    // Build 2098 verification V-1: the donor's connect fires
    // the shell's stopOtherEngine cascades, which reach back
    // into _stopMozilla; [startingDonor] is what lets
    // [cancelFromCascade] tell that self-cascade apart from a
    // genuine stop for the duration of the start.
    _startingDonor = true;
    try {
      switch (donor) {
        case 'psiphon':
          await psiphon.connect();
        case 'v2ray':
          final selected = xray.selected;
          if (selected == null) {
            return l?.emberMozillaBootstrapNoV2rayConfigIs ?? 'No V2Ray config is selected to bootstrap through.';
          }
          if (selected.protocol == Protocol.wireguard) {
            await xray.connectWireGuardWithFallback(selected);
          } else {
            await xray.connect();
          }
        case 'warp':
          await warp.connect();
      }
    } catch (_) {
      // Build 2074 (audit item 6): a plain sentence, not the
      // raw exception.
      return l?.emberMozillaBootstrapBootstrapViaCouldNot(donorName(donor, l)) ?? 'Bootstrap via ${donorName(donor)} could not start.';
    } finally {
      _startingDonor = false;
    }
    return null;
  }

  Future<void> _stopDonor() async {
    try {
      switch (donor) {
        case 'psiphon':
          await psiphon.disconnect();
        case 'v2ray':
          await xray.disconnect();
        case 'warp':
          await warp.disconnect();
      }
    } catch (_) {
      // Cleanup only: a donor that will not stop must not mask the
      // handoff's own result.
    }
  }

  bool _donorReportsUp() => switch (donor) {
    'psiphon' => psiphon.state.connected,
    'v2ray' => xray.state.running,
    'warp' => warp.connected,
    _ => false,
  };

  /// Waits until the donor both reports itself up and its SOCKS
  /// accepts a connection (a listening socket alone is not proof
  /// the donor's tunnel carries traffic, and a reported tunnel
  /// without the socket is useless to the core).
  Future<bool> _waitForDonor(int gen) async {
    final address = donorSocksAddress()!;
    final port = int.parse(address.substring(address.lastIndexOf(':') + 1));
    final deadline = DateTime.now().add(const Duration(seconds: 60));
    while (DateTime.now().isBefore(deadline)) {
      if (gen != _generation) return false;
      if (_donorReportsUp()) {
        try {
          final socket = await Socket.connect(
            '127.0.0.1',
            port,
            timeout: const Duration(seconds: 2),
          );
          socket.destroy();
          return true;
        } catch (_) {
          // Not accepting yet.
        }
      }
      await Future<void>.delayed(const Duration(milliseconds: 600));
    }
    return false;
  }

  /// Saves (or clears, when both are empty) the Worker relay pair
  /// in the core. Returns an error message, or null on success.
  ///
  /// Build 2181: the key never reaches a file. The URL is
  /// persisted by the core; the key goes to the core's memory
  /// only (the core's save clears any older file-stored key)
  /// and to the SecretStore vault, from which [pushRelayKey]
  /// re-pushes it after a core restart. The same pair arms the
  /// core's always-on fallback (network.api_relay /
  /// api_relay_enabled), so a 451 on the direct path rides the
  /// relay without a handoff. A URL saved with an empty key
  /// field keeps the vault key — the core's save clears its
  /// memory copy, so it is re-pushed right after.
  Future<String?> saveRelay(String url, String key, [AppLocalizations? l]) async {
    final trimmedUrl = url.trim();
    final trimmedKey = key.trim();
    try {
      await core.call((api) => api.saveBootstrapRelay(trimmedUrl, trimmedKey));
      if (trimmedKey.isNotEmpty) {
        await SecretStore.store(relayKeyVaultKey, trimmedKey);
        await pushRelayKey();
      } else if (trimmedUrl.isEmpty) {
        await SecretStore.delete(relayKeyVaultKey);
      } else {
        await pushRelayKey();
      }
      await core.editSettings((config) {
        final network = config['network'];
        if (network is Map<String, Object?>) {
          network['api_relay'] = trimmedUrl;
          network['api_relay_enabled'] = trimmedUrl.isNotEmpty;
        }
      });
      return null;
    } on CoreApiException {
      // Build 2074 (audit item 6): the relay result is not
      // shown verbatim — a plain sentence instead.
      return l?.emberMozillaBootstrapTheRelayCouldNot ?? 'The relay could not be saved — check the URL and key.';
    } catch (_) {
      return l?.emberMozillaBootstrapTheRelayCouldNot ?? 'The relay could not be saved — check the URL and key.';
    }
  }

  /// Pushes the vault relay key into the core's memory (build
  /// 2181): POST /api/relay/key. Best-effort — the core forgets
  /// the key on restart, so the shell calls this at core start
  /// and [saveRelay] / [prepareIfNeeded] call it before the
  /// relay is needed. Returns false when there is no vault key
  /// or the push failed; never throws.
  Future<bool> pushRelayKey() async {
    try {
      final key = await SecretStore.load(relayKeyVaultKey);
      if (key == null || key.isEmpty) return false;
      await core.call((api) => api.pushRelayKey(key));
      return true;
    } catch (_) {
      return false;
    }
  }

  /// One-time migration of a legacy relay key out of the
  /// core's config.json (build 2181 FIX, review M5): a key
  /// saved by a pre-2181 build sits plaintext in
  /// `network.bootstrap_relay_key` and stays the working key
  /// (the core falls back to it) until it is moved. Returns
  /// true only when a legacy key was found and cleared;
  /// false when there is nothing to migrate or any step
  /// failed — never throws.
  ///
  /// Why Dart, not the core: only the app can reach the
  /// SecretStore vault, so only the app can do the copy —
  /// a Go-side clear at core start would destroy the key
  /// before the app could copy it (vault empty + core
  /// restart = key lost). The order is copy-first: the
  /// vault copy lands (or a vault key already there wins —
  /// the user may have re-saved since, and the newer key
  /// must not be overwritten) BEFORE the file copy is
  /// cleared, and a failed vault store aborts the clear —
  /// the file copy is the only copy left then. The clear
  /// goes through the core's own save (URL kept, key
  /// empty), then the vault key is re-pushed so the relay
  /// keeps working with no gap.
  Future<bool> migrateLegacyRelayKey() async {
    try {
      final config = await core.settings();
      final network = config['network'];
      if (network is! Map<String, Object?>) return false;
      final legacy = network['bootstrap_relay_key'] as String?;
      if (legacy == null || legacy.isEmpty) return false;
      final url = network['bootstrap_relay_url'] as String? ?? '';
      final vaultKey = await SecretStore.load(relayKeyVaultKey);
      if (vaultKey == null || vaultKey.isEmpty) {
        final stored = await SecretStore.store(relayKeyVaultKey, legacy);
        if (!stored) return false;
      }
      await core.call((api) => api.saveBootstrapRelay(url, ''));
      await pushRelayKey();
      return true;
    } catch (_) {
      return false;
    }
  }

  /// Tests a relay (build 2181): POST /api/relay/test. [url]
  /// defaults to the saved relay; [key] defaults to the typed
  /// key when given, else the vault key. A core that cannot be
  /// reached returns a failed result instead of throwing, so
  /// the card can always render the report.
  Future<RelayTestResult> testRelay({
    String? url,
    String? key,
    AppLocalizations? l,
  }) async {
    try {
      final probeKey = key != null && key.isNotEmpty
          ? key
          : await SecretStore.load(relayKeyVaultKey);
      final j = await core.call(
        (api) => api.testRelay(url: url, key: probeKey),
      );
      return RelayTestResult.fromJson(j);
    } catch (_) {
      return RelayTestResult(
        ok: false,
        host: url ?? '',
        steps: [
          RelayTestStep(
            stage: 'connect',
            status: 'error',
            code: 'core_unreachable',
            detail:
                l?.emberMozillaBootstrapRelayTestCoreUnreachable ??
                'The core could not be reached.',
            elapsedMs: 0,
          ),
        ],
      );
    }
  }
}

/// One stage of a relay test report (build 2181): the core's
/// staged test (DNS → connect → TLS/ECH → secret → response).
/// Pure, so tests can pin the parsing. The report carries only
/// stage, status, code and detail — never the URL or the key —
/// so [copyText] is safe to paste anywhere.
class RelayTestStep {
  const RelayTestStep({
    required this.stage,
    required this.status,
    required this.code,
    required this.detail,
    required this.elapsedMs,
  });

  factory RelayTestStep.fromJson(Map<String, Object?> j) => RelayTestStep(
    stage: j['stage']?.toString() ?? '',
    status: j['status']?.toString() ?? '',
    code: j['code']?.toString() ?? '',
    detail: j['detail']?.toString() ?? '',
    elapsedMs: j['elapsed_ms'] is num
        ? (j['elapsed_ms'] as num).toInt()
        : 0,
  );

  final String stage;
  final String status;
  final String code;
  final String detail;
  final int elapsedMs;

  bool get passed => status == 'ok';
  bool get skipped => status == 'skipped';
}

/// The whole relay test report (build 2181).
class RelayTestResult {
  const RelayTestResult({
    required this.ok,
    required this.host,
    required this.steps,
  });

  factory RelayTestResult.fromJson(Map<String, Object?> j) {
    final raw = j['steps'];
    final steps = raw is List
        ? raw
              .whereType<Map<String, Object?>>()
              .map(RelayTestStep.fromJson)
              .toList()
        : const <RelayTestStep>[];
    return RelayTestResult(
      ok: j['ok'] == true,
      host: j['host']?.toString() ?? '',
      steps: steps,
    );
  }

  final bool ok;
  final String host;
  final List<RelayTestStep> steps;

  /// The report as copyable text: stage lines only — the host
  /// is the relay's own address (shown, never the key), and no
  /// secret can appear because the model never holds one.
  String copyText() {
    final lines = <String>[
      if (host.isNotEmpty) 'Relay: $host',
      'Result: ${ok ? 'passed' : 'failed'}',
    ];
    for (final s in steps) {
      final detail = s.detail.isEmpty ? '' : ' — ${s.detail}';
      lines.add('${s.stage}: ${s.status}${s.code.isEmpty ? '' : ' (${s.code})'}$detail');
    }
    return lines.join('\n');
  }
}

/// WARP as automatic backup when Mozilla fails (build 2181,
/// F2). The pure decision: the backup runs only when the gate
/// is on, Mozilla failed, and no fallback chain is already
/// running (the chain handles WARP as a link itself, so the
/// backup must never fire inside it). The shell consults this
/// before every backup attempt, and tests pin it.
abstract final class MozillaWarpBackup {
  static bool shouldAttempt({
    required bool gateOn,
    required bool mozillaFailed,
    required bool chainRunning,
  }) => gateOn && mozillaFailed && !chainRunning;
}

/// The Bootstrap card on the Mozilla accounts page: the donor
/// picker, the honest status line, and — when the relay is the
/// chosen donor — the Control-plane relay fields.
class MozillaBootstrapCard extends StatefulWidget {
  const MozillaBootstrapCard({super.key, required this.bootstrap});

  final MozillaBootstrap bootstrap;

  @override
  State<MozillaBootstrapCard> createState() => _MozillaBootstrapCardState();
}

class _MozillaBootstrapCardState extends State<MozillaBootstrapCard> {
  final _url = TextEditingController();
  final _key = TextEditingController();
  String? _relayNote;
  bool _saving = false;

  /// Build 2181 (F1): the staged relay test's in-flight flag
  /// and last report. The report never holds the URL or the
  /// key, so it is safe to render and copy.
  bool _testing = false;
  RelayTestResult? _testResult;

  MozillaBootstrap get _b => widget.bootstrap;

  @override
  void initState() {
    super.initState();
    _url.text = _b.core.status?.bootstrap?.relayUrl ?? '';
  }

  @override
  void dispose() {
    _url.dispose();
    _key.dispose();
    super.dispose();
  }

  Future<void> _saveRelay() async {
    setState(() {
      _saving = true;
      _relayNote = null;
    });
    final error = await _b.saveRelay(_url.text, _key.text, AppLocalizations.of(context));
    if (!mounted) return;
    setState(() {
      _saving = false;
      _relayNote = error ?? AppLocalizations.of(context).emberMozillaBootstrapRelaySaved;
      if (error == null) _key.clear();
    });
  }

  /// Runs the staged relay test (build 2181, F1): the typed URL
  /// when present, else the saved relay; the typed key when
  /// present, else the vault key. The report is rendered below
  /// and copied without any secret.
  Future<void> _testRelay() async {
    setState(() {
      _testing = true;
      _testResult = null;
    });
    final result = await _b.testRelay(
      url: _url.text.trim().isEmpty ? null : _url.text.trim(),
      key: _key.text.isEmpty ? null : _key.text,
      l: AppLocalizations.of(context),
    );
    if (!mounted) return;
    setState(() {
      _testing = false;
      _testResult = result;
    });
  }

  Widget _pill(String choice) {
    final on = _b.donor == choice;
    return InkWell(
      // Build 2074 (audit items 4+15): the control radius (18),
      // palette colours only, and a ≥48dp hit area — the pill
      // used to be ~37dp tall with hardcoded oranges and a
      // 10dp radius.
      borderRadius: BorderRadius.circular(18),
      onTap: _b.busy ? null : () => _b.setDonor(choice),
      child: Container(
        constraints: const BoxConstraints(minHeight: 48),
        alignment: Alignment.center,
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
        decoration: BoxDecoration(
          gradient: on
              ? LinearGradient(
                  colors: [
                    Ember.orange.withValues(alpha: 0.24),
                    Ember.orange.withValues(alpha: 0.10),
                  ],
                )
              : null,
          color: on ? null : Colors.white.withValues(alpha: 0.045),
          borderRadius: BorderRadius.circular(18),
          border: Border.all(
            color: on ? Ember.orange : MapUi.lineStrong,
            width: on ? 1.4 : 1,
          ),
        ),
        child: Text(
          MozillaBootstrap.donorName(choice, AppLocalizations.of(context)),
          style: Ember.body.copyWith(
            color: on ? Ember.text : Ember.dim,
            fontSize: Ember.fontBody,
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: Listenable.merge([_b, _b.core, _b.settings]),
      builder: (context, _) {
        final status = _b.core.status;
        final line = MozillaBootstrap.statusLine(
          donor: _b.donor,
          connected: status?.state.phase == Phase.running,
          busy: _b.busy,
          busyLabel: _b.busyLabel,
          passExpiresAt: status?.passExpiresAt ?? 0,
          now: DateTime.now(),
          l: AppLocalizations.of(context),
        );
        final relayInfo = status?.bootstrap;
        return MapGlass(
          // Build 2149 (audit A43-31): explicit — the
          // MapGlass default is now blur:false.
          blur: true,
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(AppLocalizations.of(context).emberMozillaBootstrapBootstrapVia2, style: Ember.heading),
              const SizedBox(height: 4),
              Text(
                AppLocalizations.of(context).emberMozillaBootstrapWhenMozillaIsBlocked,
                style: Ember.caption,
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final choice in AppSettings.bootstrapChoices)
                    _pill(choice),
                ],
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Icon(
                    _b.busy
                        ? Icons.hourglass_top_rounded
                        : Icons.info_outline_rounded,
                    size: 15,
                    color: Ember.faint,
                  ),
                  const SizedBox(width: 6),
                  Expanded(child: Text(line, style: Ember.dimStyle)),
                ],
              ),
              // Build 2095 (whole-app journey audit #52): a
              // real Prepare button — the handoff used to run
              // only implicitly at connect time, while the
              // home card told the user to "use Prepare in
              // Account" where no such button existed.
              if (_b.donor != 'off') ...[
                const SizedBox(height: 12),
                MapActionPill(
                  icon: Icons.key_rounded,
                  label: _b.busy ? 'Preparing\u2026' : AppLocalizations.of(context).emberMozillaBootstrapPrepareNow,
                  busy: _b.busy,
                  primary: true,
                  onTap: _b.busy
                      ? null
                      : () async {
                          final verdict = await _b.prepareIfNeeded(
                            force: true,
                            l: AppLocalizations.of(context),
                          );
                          if (!context.mounted) return;
                          if (verdict.proceed) {
                            ScaffoldMessenger.of(context).showSnackBar(
                               SnackBar(
                                content: Text(
                                  AppLocalizations.of(context).emberMozillaBootstrapPassReadyU2014Mozilla,
                                ),
                              ),
                            );
                          } else if (!verdict.cancelled) {
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(
                                content: Text(
                                  verdict.message ?? AppLocalizations.of(context).emberMozillaBootstrapBootstrapFailed,
                                ),
                                duration: const Duration(seconds: 6),
                              ),
                            );
                          }
                        },
                ),
              ],
              if (_b.donor == 'relay') ...[
                const SizedBox(height: 14),
                Text(AppLocalizations.of(context).emberMozillaBootstrapControlPlaneRelay, style: Ember.body),
                const SizedBox(height: 8),
                TextField(
                  controller: _url,
                  keyboardType: TextInputType.url,
                  autocorrect: false,
                  textDirection: TextDirection.ltr,
                  style: Ember.body,
                  decoration:
                      emberField(
                        context,
                        'https://your-relay.workers.dev',
                      ).copyWith(
                        labelText: AppLocalizations.of(context).emberMozillaBootstrapRelayBaseUrl,
                        labelStyle: const TextStyle(
                          color: Ember.faint,
                          fontSize: Ember.fontBody,
                        ),
                        floatingLabelStyle: const TextStyle(
                          color: Ember.orange,
                        ),
                      ),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _key,
                  obscureText: true,
                  autocorrect: false,
                  textDirection: TextDirection.ltr,
                  style: Ember.body.copyWith(fontFamily: 'monospace'),
                  decoration:
                      emberField(
                        context,
                        (relayInfo?.relayKeySet ?? false)
                            ? AppLocalizations.of(context).emberMozillaBootstrapKeySavedTypeTo
                            : AppLocalizations.of(context).emberMozillaBootstrapTheRelayKeySecret,
                      ).copyWith(
                        labelText: AppLocalizations.of(context).emberMozillaBootstrapRelayKey,
                        labelStyle: const TextStyle(
                          color: Ember.faint,
                          fontSize: Ember.fontBody,
                        ),
                        floatingLabelStyle: const TextStyle(
                          color: Ember.orange,
                        ),
                      ),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    // Build 2056 (audit A-H3): the one pill/button
                    // language — a MapActionPill, not a stock
                    // Material button.
                    MapActionPill(
                      icon: Icons.save_rounded,
                      label: _saving ? 'Saving…' : AppLocalizations.of(context).emberMozillaBootstrapSaveRelay,
                      busy: _saving,
                      onTap: _saveRelay,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        AppLocalizations.of(context).emberMozillaBootstrapOnlyMozillaSignIn,
                        style: Ember.caption,
                      ),
                    ),
                  ],
                ),
                if (_relayNote != null) ...[
                  const SizedBox(height: 6),
                  Text(_relayNote!, style: Ember.caption),
                ],
                // Build 2181 (F1): the relay-connectivity test —
                // the core's staged test (DNS → connect →
                // TLS/ECH → secret → response, 30 s) with a
                // per-stage report. The report never holds the
                // key, so Copy report is safe to paste anywhere.
                const SizedBox(height: 8),
                Row(
                  children: [
                    MapActionPill(
                      icon: Icons.network_check_rounded,
                      label: _testing
                          ? AppLocalizations.of(context).emberMozillaBootstrapTesting
                          : AppLocalizations.of(context).emberMozillaBootstrapTestRelay,
                      busy: _testing,
                      onTap: _testing ? null : _testRelay,
                    ),
                    if (_testResult != null) ...[
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          _testResult!.ok
                              ? AppLocalizations.of(context).emberMozillaBootstrapRelayTestPassed
                              : AppLocalizations.of(context).emberMozillaBootstrapRelayTestFailed,
                          style: Ember.caption.copyWith(
                            color: _testResult!.ok ? Ember.orange : Colors.redAccent,
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
                if (_testResult != null) ...[
                  const SizedBox(height: 8),
                  for (final step in _testResult!.steps)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 4),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Icon(
                            step.passed
                                ? Icons.check_circle_rounded
                                : step.skipped
                                ? Icons.remove_circle_outline_rounded
                                : Icons.error_rounded,
                            size: 15,
                            color: step.passed
                                ? Ember.orange
                                : step.skipped
                                ? Ember.faint
                                : Colors.redAccent,
                          ),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              step.detail.isEmpty
                                  ? '${step.stage}: ${step.status}'
                                  : '${step.stage}: ${step.status} — ${step.detail}',
                              style: Ember.caption,
                            ),
                          ),
                        ],
                      ),
                    ),
                  const SizedBox(height: 4),
                  MapActionPill(
                    icon: Icons.copy_rounded,
                    label: AppLocalizations.of(context).emberMozillaBootstrapCopyReport,
                    onTap: () async {
                      await Clipboard.setData(
                        ClipboardData(text: _testResult!.copyText()),
                      );
                      if (!context.mounted) return;
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(
                          content: Text(
                            AppLocalizations.of(context).emberMozillaBootstrapReportCopied,
                          ),
                        ),
                      );
                    },
                  ),
                ],
              ],
            ],
          ),
        );
      },
    );
  }
}
