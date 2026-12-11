/// Accounts / subscriptions: Mozilla mode is mockup 2 (usage bars,
/// the active badge, auto-rotation, the dashed add button); V2Ray mode
/// is the approved subscription mockup (usage rings, days left, the
/// per-subscription auto-update toggle, the dashed add button).

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';

import '../../core/core_api.dart';
import '../../core/core_controller.dart';
import '../../core/models.dart';
import '../../l10n/app_localizations.dart';
import '../../xray/sub_fetcher.dart';
import '../../xray/sub_fetch.dart';
import '../../xray/xray_controller.dart';
import '../../xray/xray_models.dart';
import '../format.dart' hide maskEmail;
import '../signin_dialog.dart';
import 'ember_dialogs.dart';
import 'ember_format.dart';
import 'ember_home.dart' show maskEmail;
import 'ember_theme.dart';
import 'fastest_prune_sheet.dart';
import 'map_widgets.dart';
import 'mozilla_bootstrap.dart';
import 'profile_row.dart';
import 'qr_pages.dart' show showSubscriptionQr;

class EmberAccounts extends StatelessWidget {
  const EmberAccounts({
    super.key,
    required this.core,
    required this.xray,
    required this.v2ray,
    this.bootstrap,
    this.signinBrowserFallbackOffer = false,
  });

  final CoreController core;
  final XrayController xray;
  final bool v2ray;

  /// Build 2105 (Mozilla feature 1): the sign-in dialog's
  /// failure-screen browser offer follows the owner's setting;
  /// the shell passes AppSettings in. Default off keeps other
  /// constructions' dialogs exactly as before.
  final bool signinBrowserFallbackOffer;

  /// The Mozilla bootstrap helper (build 2034); the shell owns
  /// it. Optional so other constructions of this page keep
  /// working — the card simply does not render without it.
  final MozillaBootstrap? bootstrap;

  @override
  // Build 2075 (item 30): the account pages hold sign-in
  // state and subscription URLs — overlay-guarded.
  Widget build(BuildContext context) => OverlayGuard(
    child: v2ray
        ? _V2raySubs(xray: xray)
        : _MozillaAccounts(
            core: core,
            bootstrap: bootstrap,
            signinBrowserFallbackOffer: signinBrowserFallbackOffer,
          ),
  );
}

// ---------------------------------------------------------------- Mozilla

class _MozillaAccounts extends StatelessWidget {
  const _MozillaAccounts({
    required this.core,
    this.bootstrap,
    this.signinBrowserFallbackOffer = false,
  });
  final CoreController core;
  final MozillaBootstrap? bootstrap;
  final bool signinBrowserFallbackOffer;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return ListenableBuilder(
      listenable: core,
      builder: (context, _) {
        // Build 2074 (audit item 17): keep the unfiltered list
        // for the empty check — filtering to enabled first made
        // an all-disabled list falsely read "no accounts yet".
        final allAccounts = core.accounts?.accounts ?? const <Account>[];
        // Build 2095 (whole-app journey audit #53): disabled
        // accounts are SHOWN (with their state and an Enable
        // action) — the enabled-only filter hid them entirely,
        // so an account turned off in the legacy UI could
        // never be turned back on here.
        final accounts = allAccounts;
        // Build 2096 (post-2095 audit L22): the accounts
        // lists sit in the frost region like the config
        // lists — build 2095's appearance batch missed
        // these two panels.
        // Build 2150 (engine appearance audit E49-14): the
        // frost settles — the bare blur read as a grey smear
        // over this page's top half.
        return MapListFrost(
          settle: true,
          child: ListView(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
            children: [
              // Build 2145 (composition rebuild, pro6-mozilla):
              // the glass header panel is retired — the page
              // opens with the sample's composition: a
              // centred thin orange ring emblem (the mark this
              // surface already uses — an account letter in an
              // orange ring, build 2144's account mark; no new
              // asset is invented), the hero word, then the
              // accounts title and the auto-rotation row open
              // over the page ground. Title, toggle and
              // callbacks unchanged.
              // Build 2150 (engine appearance audit E49-03):
              // the page's own ✕ is gone — this is a shell
              // tab, and the shell header's BACK is the one
              // way out (the duplication A48-04 removed from
              // WireGuard in 2149).
              Center(
                child: Container(
                  // Fidelity rollout batch 3 (pro6-mozilla):
                  // the ring grows to the sample's emblem
                  // scale with its 1.5 dp stroke — same mark,
                  // same letter, no new asset.
                  width: 120,
                  height: 120,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    border: Border.all(color: Ember.orange, width: 1.5),
                  ),
                  alignment: Alignment.center,
                  child: Text(
                    l.modeMozilla.isEmpty ? '?' : l.modeMozilla[0],
                    style: Ember.hero.copyWith(color: Ember.orange),
                  ),
                ),
              ),
              const SizedBox(height: 14),
              Center(child: Text(l.modeMozilla, style: Ember.hero)),
              const SizedBox(height: 6),
              Center(
                child: Text(
                  l.accountsTitle,
                  style: Ember.microLabel,
                  textAlign: TextAlign.center,
                ),
              ),
              const SizedBox(height: 16),
              Row(
                children: [
                  Text(l.autoRotation, style: Ember.body),
                  const Spacer(),
                  _RotationToggle(core: core),
                ],
              ),
              const SizedBox(height: 14),
              if (bootstrap != null) ...[
                MozillaBootstrapCard(bootstrap: bootstrap!),
                const SizedBox(height: 14),
              ],
              if (accounts.isEmpty)
                EmberEmpty(
                  icon: Icons.people_outline_rounded,
                  text: allAccounts.isEmpty
                      ? l.noAccountsYet
                      : AppLocalizations.of(context).emberAccountsAccountsAreSavedBut,
                )
              else
                for (final account in accounts) ...[
                  _AccountCard(
                    core: core,
                    account: account,
                    signinBrowserFallbackOffer: signinBrowserFallbackOffer,
                  ),
                  const SizedBox(height: 11),
                ],
              const SizedBox(height: 4),
              // Fidelity rollout batch 3 (pro6-mozilla): the
              // dashed add box retires for the batch's bare
              // add row — plus glyph and the orange label on
              // the ground, no border (the Subscriptions
              // 'Add from URL' row's language). Same label,
              // same sign-in dialog behind it. (DashedAddButton
              // keeps its other call sites untouched.)
              InkWell(
                onTap: () => showSignInDialog(
                  context,
                  core,
                  browserFallbackOffer: signinBrowserFallbackOffer,
                ),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  child: Row(
                    children: [
                      const Icon(
                        Icons.add_rounded,
                        size: 18,
                        color: Ember.orange,
                      ),
                      const SizedBox(width: 10),
                      Text(
                        l.addFirefoxAccount,
                        style: const TextStyle(
                          fontSize: Ember.fontTitle,
                          fontWeight: FontWeight.w600,
                          color: Ember.orange,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

/// The rotation toggle reads and writes the core's settings.
class _RotationToggle extends StatefulWidget {
  const _RotationToggle({required this.core});
  final CoreController core;

  @override
  State<_RotationToggle> createState() => _RotationToggleState();
}

class _RotationToggleState extends State<_RotationToggle> {
  bool? _enabled;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    try {
      final settings = await widget.core.settings();
      final rotation = settings['rotation'];
      if (mounted) {
        setState(() {
          _enabled = rotation is Map ? rotation['enabled'] == true : false;
        });
      }
    } catch (_) {
      // Build 2097 (post-2096 audit C-L13): a failed read
      // leaves the toggle UNKNOWN — neutral and disabled,
      // the 2074 loading pattern — not OFF. Build 2096
      // invented an OFF the core never reported; a tap
      // from that false base would have written the wrong
      // value over a working rotation setting.
    }
  }

  Future<void> _set(bool value) async {
    setState(() => _enabled = value);
    try {
      await widget.core.editSettings((config) {
        final rotation = config['rotation'];
        if (rotation is Map<String, Object?>) rotation['enabled'] = value;
      });
    } catch (_) {
      if (mounted) setState(() => _enabled = !value);
    }
  }

  @override
  // Build 2074 (audit item 7): while the real setting loads,
  // the toggle renders neutral and disabled (dimmed, OFF
  // position, no tap) instead of claiming ON with
  // `_enabled ?? true`; the real value takes over once known.
  Widget build(BuildContext context) => Opacity(
    opacity: _enabled == null ? 0.5 : 1,
    child: EmberToggle(
      value: _enabled ?? false,
      onChanged: _enabled == null ? null : _set,
    ),
  );
}

/// Build 2095 (whole-app journey audit #24): account actions
/// report their failures — refresh and remove used to run
/// unawaited and silent, so a failed refresh looked done.
void _accountActionFailed(BuildContext context, Object e) {
  final text = e.toString();
  ScaffoldMessenger.of(context).showSnackBar(
    SnackBar(
      content: Text(
        text.length > 160 ? '${text.substring(0, 160)}\u2026' : text,
      ),
      duration: const Duration(seconds: 5),
    ),
  );
}

Future<void> _runAccountAction(
  BuildContext context,
  Future<void> Function() action,
) async {
  try {
    await action();
  } catch (e) {
    if (context.mounted) _accountActionFailed(context, e);
  }
}

/// Build 2095 (whole-app journey audit #7): the re-sign-in
/// flow the legacy accounts page always had — the Ember card
/// showed a "Sign-in needed" chip with no way through it, a
/// dead end. A 409 from the core means no stored password:
/// fall back to the pre-filled sign-in dialog.
Future<void> _signInAgainMozilla(
  BuildContext context,
  CoreController core,
  Account account, {
  bool browserFallbackOffer = false,
}) async {
  final api = core.api;
  // Build 2098 (post-2097 audit L24): a not-yet-ready core
  // used to swallow the tap entirely — the button looked
  // dead. It says so now, in plain words.
  if (api == null) {
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
         SnackBar(
          content: Text(
            AppLocalizations.of(context).emberAccountsTheMozillaCoreIs,
          ),
        ),
      );
    }
    return;
  }
  try {
    final started = await api.startSignInAgain(account.id);
    if (context.mounted) {
      await showSignInDialog(
        context,
        core,
        started: started,
        browserFallbackOffer: browserFallbackOffer,
      );
    }
  } on CoreApiException catch (e) {
    if (!context.mounted) return;
    if (e.statusCode == 409) {
      await showSignInDialog(
        context,
        core,
        email: account.email,
        browserFallbackOffer: browserFallbackOffer,
      );
    } else {
      _accountActionFailed(context, e);
    }
  } catch (e) {
    if (context.mounted) _accountActionFailed(context, e);
  }
}

class _AccountCard extends StatelessWidget {
  const _AccountCard({
    required this.core,
    required this.account,
    this.signinBrowserFallbackOffer = false,
  });
  final CoreController core;
  final Account account;
  final bool signinBrowserFallbackOffer;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final usage = account.usage;
    final label = account.email.isEmpty ? account.name : account.email;
    // Build 2145 (composition rebuild, pro6-mozilla): the
    // glass card is retired — the account is a hairline
    // panel of labelled rows (ACCOUNT / STATUS), the
    // sample's composition. The state the chips carried
    // moves into the STATUS row (same facts, same words);
    // the ring emblem moved to the page head. EXIT row:
    // GAP — this surface has no exit/relay selection (the
    // relay choice lives on the bootstrap card), so no
    // row is drawn for it.
    final statusText = account.active
        ? l.activeBadge
        : account.needsSignIn
        ? l.signInNeeded
        : !account.enabled
        // Build 2095 (audit #53): the turned-off state is
        // named on the card.
        ? AppLocalizations.of(context).emberAccountsTurnedOff
        : '—';
    final statusDot = account.active
        ? Ember.green
        : account.needsSignIn
        ? Ember.red
        : MapUi.dim;
    // Fidelity rollout batch 3 (pro6-mozilla): the usage
    // figure's parts and the fraction of the quota LEFT —
    // the sample's line shows what remains (batch 2's
    // group-head composition), where the retired UsageBar
    // filled what was used.
    final remainingParts = usage == null
        ? const <String>[]
        : fmtBytes(usage.remainingBytes).split(' ');
    final leftFraction = usage != null && usage.limitBytes > 0
        ? (usage.remainingBytes / usage.limitBytes).clamp(0.0, 1.0)
        : 0.0;
    return DecoratedBox(
      decoration: BoxDecoration(
        border: Border.all(color: MapUi.line),
        borderRadius: Ember.radius,
      ),
      child: Material(
        color: Colors.transparent,
        borderRadius: Ember.radius,
        child: InkWell(
          borderRadius: Ember.radius,
          // Build 2095 (audit #7): a card that needs sign-in
          // routes its tap to the sign-in flow, not to
          // activate (which the core refuses for it);
          // activation failures surface instead of
          // vanishing. (Was GlassCard's onTap — same rule.)
          onTap: account.needsSignIn
              ? () => _signInAgainMozilla(
                  context,
                  core,
                  account,
                  browserFallbackOffer: signinBrowserFallbackOffer,
                )
              : account.active || !account.enabled
              ? null
              : () => _runAccountAction(context, () => core.activate(account)),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Text(AppLocalizations.of(context).emberAccountsAccountLabel, style: Ember.microLabel),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Text(
                        maskEmail(label),
                        style: Ember.heading.copyWith(
                          fontSize: Ember.fontTitle,
                        ),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    // Build 2058 (audit §5 Subscriptions/Accounts):
                    // the card is tappable when inactive (activates
                    // the account) but nothing said so — a chevron
                    // marks the affordance.
                    // Build 2098 (post-2097 audit L24): only when
                    // the card IS tappable — a turned-off account's
                    // card takes no tap (onTap is null above), and
                    // it used to wear the chevron anyway.
                    if (!account.active &&
                        (account.needsSignIn || account.enabled))
                      const Padding(
                        padding: EdgeInsets.only(right: 2),
                        child: Icon(
                          Icons.chevron_right_rounded,
                          size: 19,
                          color: MapUi.dim,
                        ),
                      ),
                    // Build 2092 (items 24/25): the menu button
                    // gets the full 48 dp target, and Remove
                    // confirms first, naming the account — it used
                    // to sign the account out on one tap.
                    // Build 2145: the manage menu wears the
                    // sample's orange MANAGE text instead of the
                    // ⋮ glyph — same menu, same items, same
                    // callbacks, same 48 dp target.
                    ConstrainedBox(
                      constraints: const BoxConstraints(
                        minWidth: 48,
                        minHeight: 48,
                      ),
                      child: PopupMenuButton<String>(
                        padding: EdgeInsets.zero,
                        color: Ember.card,
                        onSelected: (v) async {
                          if (v == 'refresh') {
                            await _runAccountAction(
                              context,
                              () => core.refreshQuota(account),
                            );
                          }
                          // Build 2095 (audit #53): enable/disable
                          // lives on the card it affects.
                          if (v == 'enable') {
                            await _runAccountAction(
                              context,
                              () => core.setEnabled(account, true),
                            );
                          }
                          if (v == 'disable') {
                            await _runAccountAction(
                              context,
                              () => core.setEnabled(account, false),
                            );
                          }
                          if (v == 'remove') {
                            final confirmed = await showEmberConfirm(
                              context,
                              title: l.removeAccount,
                              message:
                                  AppLocalizations.of(context).emberAccountsRemoveTheAccountSigns((account.email).toString()),
                              confirmLabel: l.removeAccount,
                            );
                            if (confirmed && context.mounted) {
                              await _runAccountAction(context, () async {
                                await core.remove(account);
                                // Build 2095 (audit #24): the FxA
                                // browser session goes with the
                                // account — its cookies used to
                                // survive removal, so the next
                                // sign-in opened already
                                // authenticated as the removed
                                // account. The app's only WebView
                                // is the FxA one.
                                try {
                                  await WebViewCookieManager().clearCookies();
                                } catch (_) {
                                  // No WebView plugin on this host.
                                }
                              });
                            }
                          }
                        },
                        itemBuilder: (_) => [
                          PopupMenuItem(
                            value: 'refresh',
                            child: Text(l.refreshQuota),
                          ),
                          PopupMenuItem(
                            value: account.enabled ? 'disable' : 'enable',
                            child: Text(
                              account.enabled ? AppLocalizations.of(context).emberAccountsTurnOff : AppLocalizations.of(context).emberAccountsTurnOn,
                            ),
                          ),
                          PopupMenuItem(
                            value: 'remove',
                            child: Text(
                              l.removeAccount,
                              style: const TextStyle(color: Ember.red),
                            ),
                          ),
                        ],
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 14,
                          ),
                          child: Text(AppLocalizations.of(context).emberAccountsManageLabel, style: Ember.microLabelOrange),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Container(height: 1, color: MapUi.line),
                const SizedBox(height: 12),
                // The STATUS row: the state the chips used
                // to carry, with its dot (green active, red
                // sign-in needed, dim otherwise).
                Row(
                  children: [
                    Text(AppLocalizations.of(context).emberAccountsStatusLabel, style: Ember.microLabel),
                    const SizedBox(width: 14),
                    Container(
                      width: 8,
                      height: 8,
                      decoration: BoxDecoration(
                        color: statusDot,
                        shape: BoxShape.circle,
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(child: Text(statusText, style: Ember.body)),
                  ],
                ),
                if (account.needsSignIn) ...[
                  const SizedBox(height: 12),
                  // Build 2145 wore the sample's flat-orange
                  // pill here; fidelity rollout batch 3
                  // (pro6-mozilla) re-reads the sample: its
                  // connect action is the SLIM hairline pill
                  // with the tracked label — the Home slim
                  // bar's language (R2). Same localized label
                  // verbatim, same callback.
                  Material(
                    color: Colors.transparent,
                    child: InkWell(
                      borderRadius: BorderRadius.circular(999),
                      onTap: () => _signInAgainMozilla(
                        context,
                        core,
                        account,
                        browserFallbackOffer: signinBrowserFallbackOffer,
                      ),
                      child: Container(
                        height: 46,
                        decoration: BoxDecoration(
                          border: Border.all(color: MapUi.line),
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            const Icon(
                              Icons.login_rounded,
                              size: 16,
                              color: Ember.orange,
                            ),
                            const SizedBox(width: 8),
                            Text(
                              l.signInAgain,
                              style: const TextStyle(
                                fontSize: Ember.fontBody,
                                fontWeight: FontWeight.w600,
                                letterSpacing: 2.4,
                                color: Ember.text,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ],
                // Build 2095 (audit #54): an unread quota SAYS it
                // has not been read — the card used to show nothing
                // at all, indistinguishable from "no quota concept".
                if (usage == null) ...[
                  const SizedBox(height: 10),
                  Text(
                    AppLocalizations.of(context).emberAccountsQuotaNotReadYet,
                    style: Ember.caption,
                  ),
                ],
                if (usage != null) ...[
                  const SizedBox(height: 14),
                  // Fidelity rollout batch 3 (pro6-mozilla):
                  // the 6 dp gradient UsageBar retires — the
                  // usage is the Servers group head's quiet
                  // figure + line (batch 2, accepted): the
                  // remaining quota as the numeral figure,
                  // the 2 px line of what is LEFT, then the
                  // same words the card always carried (the
                  // remaining sentence, the used-of-total
                  // line with its reset date — build 2095
                  // audit #54 facts, verbatim).
                  if (usage.unlimited)
                    Text(AppLocalizations.of(context).emberAccountsUnlimitedPlan, style: Ember.heading)
                  else ...[
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.baseline,
                      textBaseline: TextBaseline.alphabetic,
                      children: [
                        Text(remainingParts.first, style: Ember.numeral),
                        if (remainingParts.length > 1) ...[
                          const SizedBox(width: 6),
                          Text(
                            remainingParts.sublist(1).join(' '),
                            style: Ember.heading.copyWith(
                              fontWeight: FontWeight.w300,
                            ),
                          ),
                        ],
                        const Spacer(),
                        Padding(
                          padding: const EdgeInsets.only(bottom: 6),
                          child: Text(AppLocalizations.of(context).emberAccountsRemainingLabel, style: Ember.microLabel),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(2),
                      child: Container(
                        height: 2,
                        color: MapUi.line,
                        child: Align(
                          alignment: AlignmentDirectional.centerStart,
                          child: FractionallySizedBox(
                            widthFactor: leftFraction,
                            child: Container(color: Ember.orange),
                          ),
                        ),
                      ),
                    ),
                  ],
                  const SizedBox(height: 8),
                  Text(
                    l.remainingGb(fmtGigabytes(usage.remainingBytes)),
                    style: Ember.microLabel,
                  ),
                  const SizedBox(height: 3),
                  if (!usage.unlimited)
                    Text(
                      AppLocalizations.of(context).emberAccountsOfUsed((fmtGigabytes(usage.usedBytes)).toString(), (fmtGigabytes(usage.limitBytes)).toString(), (usage.resetAt == null ? '' : AppLocalizations.of(context).emberAccountsResetsSuffix(('${usage.resetAt!.year}-${usage.resetAt!.month.toString().padLeft(2, '0')}-${usage.resetAt!.day.toString().padLeft(2, '0')}').toString())).toString()),
                      style: Ember.caption,
                    ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------ V2Ray

class _V2raySubs extends StatefulWidget {
  const _V2raySubs({required this.xray});
  final XrayController xray;

  @override
  State<_V2raySubs> createState() => _V2raySubsState();
}

class _V2raySubsState extends State<_V2raySubs> {
  /// Build 2165: the chip strip's selected subscription —
  /// null until the first build seeds it with the first
  /// subscription; self-heals in build when the selected
  /// subscription disappears.
  String? _selectedSubId;

  /// The band Ping's run state (the delay funnel is global;
  /// while it runs the band's Ping reads Stop).
  bool _bandPinging = false;

  /// Subscription ids with a refresh in flight — one guard
  /// for the band's refresh button and its Update action.
  final Set<String> _updatingSubs = {};

  XrayController get xray => widget.xray;

  /// "Keep only the fastest" (build 2033, sheet replaced in
  /// build 2076 — feature queue #6): the shared Map Control
  /// sheet states the exact counts, the N picker and the
  /// warning, and Cancel deletes nothing.
  Future<void> _keepFastestFlow(Subscription sub) async {
    final removed = await showFastestPruneSheet(
      context,
      xray: xray,
      scope: xray.profilesOf(sub),
      scopeName: sub.name,
      restoreNote:
          AppLocalizations.of(context).emberAccountsARefreshOfThis,
      onRunTestAll: () async {
        final cancelled = await xray.testAllDelays(only: xray.profilesOf(sub));
        if (!cancelled) xray.sortProfilesByDelay();
      },
    );
    if (removed != null && removed > 0 && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            AppLocalizations.of(context).emberAccountsRemovedConfig((latDigits(removed)).toString(), (removed == 1 ? '' : 's').toString()),
          ),
        ),
      );
    }
  }

  /// Deletes this subscription — after a confirmation that
  /// names it (build 2074, audit item 18).
  Future<void> _confirmDelete(Subscription sub) async {
    final l = AppLocalizations.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l.deleteSubscription, style: Ember.heading),
        content: Text(
          AppLocalizations.of(context).emberAccountsDeleteAndRemoveIts((sub.name).toString()),
          style: Ember.body,
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child:  Text(AppLocalizations.of(context).emberShellCancel),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(
              l.deleteSubscription,
              style: const TextStyle(color: Ember.red),
            ),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    await xray.deleteSubscription(sub);
  }

  /// Refreshes this subscription, surfacing the fetcher's
  /// specific words on failure (build 2050, audit C-2).
  Future<void> _updateSub(Subscription sub) async {
    if (_updatingSubs.contains(sub.id)) return;
    setState(() => _updatingSubs.add(sub.id));
    final l = AppLocalizations.of(context);
    try {
      await xray.updateSubscription(sub);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              subFailureText2159(
                e,
                resilient: xray.settings.subResilientDownload,
                fallback: l.subUpdateFailed,
                host: Uri.tryParse(sub.url)?.host ?? '',
              ),
            ),
            duration: const Duration(seconds: 6),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _updatingSubs.remove(sub.id));
    }
  }

  /// Build 2165: the band's Ping — the per-sub scoped test
  /// (build2165-progress.md reconciliation): testAllDelays
  /// over only this subscription's profiles, and the
  /// Best/Last-ping summary recorded into the
  /// subscription's fields + saved (the build 2133
  /// _pingGroup record semantics — no re-sort). While the
  /// funnel runs, Ping is Stop.
  Future<void> _pingSub(Subscription sub) async {
    if (xray.scanRunning) {
      // Build 2183: a tap during another scan used to stop
      // it and run nothing — Ping looked dead. Stop the
      // other scan and SAY so; the next tap runs this
      // subscription. Our own run still toggles off silently
      // (the button reads Stop while it runs).
      final ownRun = _bandPinging;
      xray.stopTestAll();
      if (!ownRun && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              AppLocalizations.of(context)
                  .emberServersStoppingPreviousScanTapAgain,
            ),
          ),
        );
      }
      return;
    }
    final members = xray.profilesOf(sub);
    if (members.isEmpty) return;
    setState(() => _bandPinging = true);
    try {
      final cancelled = await xray.testAllDelays(only: members);
      if (!cancelled) {
        Profile? best;
        for (final p in members) {
          if (p.delayMs >= 0 && (best == null || p.delayMs < best.delayMs)) {
            best = p;
          }
        }
        sub.lastPingMs = DateTime.now().millisecondsSinceEpoch;
        sub.bestPingName = best?.displayName ?? '';
        sub.bestPingMs = best?.delayMs ?? -1;
        await xray.save();
      }
    } finally {
      if (mounted) setState(() => _bandPinging = false);
    }
  }

  /// Build 2147 (feature #5): the per-group balancer opt-in
  /// — the Servers group header's semantics, on this band.
  Future<void> _toggleBalancer(Subscription sub) async {
    final ids = xray.settings.balancerGroupIds;
    if (ids.contains(sub.id)) {
      ids.remove(sub.id);
    } else {
      ids.add(sub.id);
    }
    await xray.save();
    xray.notifySettingsChanged();
    if (mounted) setState(() {});
  }

  /// The selected subscription's ⋮ menu — _SubCard's items
  /// (build 2165), plus the checked Auto-update item the
  /// card's footer toggle becomes (build2165-progress.md).
  void _subMenu(Subscription sub, String v) {
    final count = xray.profilesOf(sub).length;
    if (v == 'fastest') {
      unawaited(_keepFastestFlow(sub));
    }
    if (v == 'qr') {
      unawaited(showSubscriptionQr(context, sub));
    }
    // Build 2095 (V2Ray journey audit #4): edit in place.
    if (v == 'edit') {
      unawaited(showAddSubscriptionSheet(context, xray, existing: sub));
    }
    // Build 2095 (V2Ray journey audit #24): the stored URL
    // was reachable nowhere.
    if (v == 'copyurl') {
      // Build 2095 (audit 5-4): self-clearing copy.
      unawaited(copySensitive(sub.url));
      ScaffoldMessenger.of(
        context,
      ).showSnackBar( SnackBar(content: Text(AppLocalizations.of(context).emberAccountsSubscriptionUrlCopied)));
    }
    // Build 2161 (per-group export): the group's configs as
    // share links on the self-clearing clipboard.
    if (v == 'export') {
      final text = xray.subscriptionExportText(sub);
      if (text.isEmpty) {
        ScaffoldMessenger.of(context).showSnackBar(
           SnackBar(content: Text(AppLocalizations.of(context).emberAccountsThisGroupHasNo)),
        );
      } else {
        unawaited(copySensitive(text));
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              AppLocalizations.of(context).emberAccountsExportedToTheClipboard((latDigits(count)).toString(), (count == 1 ? 'config' : 'configs').toString()),
            ),
          ),
        );
      }
    }
    if (v == 'autoupdate') {
      unawaited(() async {
        sub.autoUpdate = !sub.autoUpdate;
        await xray.save();
        if (mounted) setState(() {});
      }());
    }
    if (v == 'delete') {
      unawaited(_confirmDelete(sub));
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return ListenableBuilder(
      listenable: xray,
      builder: (context, _) {
        final subs = xray.subscriptions;
        // The selection self-heals: the first subscription
        // until a chip is tapped; back to the first when the
        // selected one disappears.
        Subscription? selected;
        for (final s in subs) {
          if (s.id == _selectedSubId) {
            selected = s;
            break;
          }
        }
        selected ??= subs.isEmpty ? null : subs.first;
        if (selected != null) _selectedSubId = selected.id;
        final sel = selected;
        return MapListFrost(
          // Build 2096 (post-2095 audit L22): frost region,
          // as the config lists got in build 2095.
          // Build 2150 (audit E49-14): settled, as above.
          settle: true,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // Build 2165: the compact hero — the
                    // title at 40sp with the Add text action
                    // at its right (the same sheet as ever).
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.center,
                      children: [
                        Expanded(
                          child: Text(
                            l.subscriptionsTitle,
                            // Build 2165: the compact page
                            // title (fontPageTitle) — the
                            // render's 54sp word is drawn in
                            // a narrower face; in Roboto the
                            // full 'Subscriptions' ellipsizes
                            // at 54 beside the Add action, so
                            // the compact step carries it
                            // whole, as on the V2Ray page.
                            style: Ember.hero.copyWith(
                              fontSize: Ember.fontPageTitle,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        TextButton(
                          onPressed: () =>
                              showAddSubscriptionSheet(context, xray),
                          child:  Text(
                            AppLocalizations.of(context).emberServersAdd,
                            style: TextStyle(
                              fontSize: Ember.fontSmall,
                              fontWeight: FontWeight.w700,
                              letterSpacing: 1.2,
                              color: Ember.orange,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    // The summary row: the caption at the
                    // left, Update-all at the right (the
                    // V2Ray page's summary-row pattern).
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            l.tabSummary(subs.length, xray.profiles.length),
                            style: const TextStyle(
                              fontSize: Ember.fontMicro,
                              color: MapUi.faint,
                            ),
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        if (subs.isNotEmpty)
                          // Build 2092 (item 28): Update all
                          // shows its busy state and cannot
                          // stack runs.
                          _UpdateAllButton(
                            label: l.updateAll,
                            onRun: () async {
                              // Build 2095 (V2Ray journey
                              // audit #7): the counts reach
                              // the user — a partial failure
                              // used to look identical to a
                              // clean run.
                              final r = await xray.updateAllSubscriptions();
                              if (context.mounted) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(
                                    content: Text(
                                      r.failed == 0
                                          ? AppLocalizations.of(context).emberAccountsAllSubscriptionsUpdated((latDigits(r.updated)).toString())
                                          : AppLocalizations.of(context).emberAccountsUpdatedFailed((latDigits(r.updated)).toString(), (latDigits(r.failed)).toString()),
                                    ),
                                  ),
                                );
                              }
                            },
                          ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    if (subs.isEmpty)
                      EmberEmpty(
                        icon: Icons.subscriptions_outlined,
                        text: l.noSubscriptionsYet,
                      )
                    else ...[
                      // Build 2165: the subscription chip
                      // strip (name · live count) + the
                      // '+ Add' chip — the render's selector.
                      SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        child: Row(
                          children: [
                            for (final sub in subs) ...[
                              EmberChip(
                                label:
                                    '${sub.name} · ${latDigits(xray.profilesOf(sub).length)}',
                                selected: sel != null && sub.id == sel.id,
                                onTap: () =>
                                    setState(() => _selectedSubId = sub.id),
                              ),
                              const SizedBox(width: 6),
                            ],
                            EmberChip(
                              label: AppLocalizations.of(context).emberAccountsAdd,
                              onTap: () =>
                                  showAddSubscriptionSheet(context, xray),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 12),
                      if (sel != null)
                        _SubBand(
                          xray: xray,
                          sub: sel,
                          pinging: _bandPinging,
                          onUpdate: () => _updateSub(sel),
                          onPing: () => unawaited(_pingSub(sel)),
                          onPrune: () => unawaited(_keepFastestFlow(sel)),
                          onToggleBalancer: () =>
                              unawaited(_toggleBalancer(sel)),
                          onMenu: (v) => _subMenu(sel, v),
                        ),
                    ],
                  ],
                ),
              ),
              if (sel != null)
                Expanded(
                  child: xray.profilesOf(sel).isEmpty
                      ? Padding(
                          padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
                          child: Align(
                            alignment: Alignment.topLeft,
                            // Build 2170 (F3): an empty group
                            // states WHY from the sub's stamps
                            // (never updated / update failed)
                            // before the generic words.
                            child: Text(
                              subEmptyStateText2170(l, sel, 0) ??
                                  l.noProfilesYet,
                              style: Ember.caption,
                            ),
                          ),
                        )
                      : ListView.builder(
                          padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
                          itemCount: xray.profilesOf(sel).length,
                          itemBuilder: (context, i) => DenseProfileRow(
                            xray: xray,
                            profile: xray.profilesOf(sel)[i],
                          ),
                        ),
                ),
            ],
          ),
        );
      },
    );
  }
}

/// "Updated 12 min ago" for a subscription card (build 2050,
/// sample D); '' when it never refreshed.
/// Build 2170 (F3): why a subscription group is empty,
/// read off the model's own stamps — the state text the
/// V2Ray group chip and this page's empty state share.
/// Null when the group has configs, or when it updated
/// successfully and simply holds none (the bare count
/// speaks for itself then). A failed attempt outranks
/// never-updated: failedAttempts > 0 means an attempt WAS
/// made. Digits ride latDigits (the standing rule).
String? subEmptyStateText2170(
  AppLocalizations l,
  Subscription sub,
  int profileCount,
) {
  if (profileCount > 0) return null;
  if (sub.failedAttempts > 0) {
    return latDigits(l.subUpdateFailedAttempts(sub.failedAttempts));
  }
  if (sub.lastUpdatedMs == 0 && sub.lastAttemptMs == 0) {
    return l.subNotUpdatedYet;
  }
  return null;
}

String _subUpdatedAgo(int lastUpdatedMs, AppLocalizations l) {
  if (lastUpdatedMs <= 0) return '';
  final d = DateTime.now().millisecondsSinceEpoch - lastUpdatedMs;
  if (d < 60 * 1000) return l.emberAccountsUpdatedJustNow;
  if (d < 3600 * 1000) return l.emberAccountsUpdatedMinAgo((latDigits(d ~/ 60000)).toString());
  if (d < 86400 * 1000) return l.emberAccountsUpdatedHAgo((latDigits(d ~/ 3600000)).toString());
  return l.emberAccountsUpdatedDAgo((latDigits(d ~/ 86400000)).toString());
}

/// Build 2183 (per-sub ping render): one group's recorded
/// ping summary as a single line — "Best: NAME · MS ms ·
/// Last ping: AGO", or 'Not tested yet' when no run has
/// completed. The fields were written since build 2133 and
/// never read by any UI; the Accounts band and the Servers
/// group header share these words (same fields, same line).
/// The "ago" reuses formatSince's words (Latin digits).
///
/// Build 2184 (Low 6): the summary must never contradict
/// the rows under it. Keying solely on [lastPingMs] said
/// "Not tested yet" over rows already showing latencies
/// whenever delays arrived without a recorded per-sub ping
/// (backup restore, import, health check, single-row test).
/// Callers now pass the group's own [profiles] — the same
/// stored delayMs/delayFailed the rows render — and the
/// Best figure derives from them: tested rows yield a Best
/// (and, with no recorded ping time, the tested/working
/// count instead of an invented "last ping"), while
/// "Not tested yet" survives only when nothing in the
/// group carries a result. A recorded [lastPingMs] still
/// supplies the "Last ping: AGO" part, and a stored best
/// whose row is gone no longer outlives it.
String pingSummaryText(
  AppLocalizations l,
  String bestName,
  int bestMs,
  int lastPingMs, {
  List<Profile>? profiles,
}) {
  Profile? rowBest;
  var tested = 0;
  var alive = 0;
  if (profiles != null) {
    for (final p in profiles) {
      if (p.delayMs >= 0) {
        tested++;
        alive++;
        if (rowBest == null || p.delayMs < rowBest.delayMs) rowBest = p;
      } else if (p.delayFailed) {
        tested++;
      }
    }
  }
  if (lastPingMs <= 0 && tested == 0) return l.notTestedYet;
  final parts = <String>[];
  if (profiles != null) {
    if (rowBest != null) {
      parts.add(l.bestPingResult(rowBest.displayName, rowBest.delayMs));
    }
  } else if (bestMs >= 0) {
    parts.add(l.bestPingResult(bestName, bestMs));
  }
  if (lastPingMs > 0) {
    parts.add(
      l.lastPingLabel(
        formatSince(l, DateTime.fromMillisecondsSinceEpoch(lastPingMs)),
      ),
    );
  } else {
    // Tested rows but no recorded ping run: say what the
    // rows prove, never a fabricated ping time.
    parts.add(
      l.emberAccountsOfTestedNodesWorking(
        latDigits(alive).toString(),
        latDigits(tested).toString(),
      ),
    );
  }
  return parts.join(' · ');
}

/// Build 2165: the selected subscription's compact summary
/// band (render3.py subs_c) — the _SubCard's facts and
/// actions, recomposed: name row (name · nodes · refresh ·
/// ⋮), the updated/health line with days-left at its right,
/// the 2dp remaining-fraction traffic bar + its one line
/// (or the expiry-only variant, or noUsageInfo), the
/// quotaLow warning, and the actions row (Update / Ping /
/// Prune … Balancer toggle). The card's auto-update footer
/// toggle rides the ⋮ menu as a checked item
/// (build2165-progress.md).
class _SubBand extends StatefulWidget {
  const _SubBand({
    required this.xray,
    required this.sub,
    required this.pinging,
    required this.onUpdate,
    required this.onPing,
    required this.onPrune,
    required this.onToggleBalancer,
    required this.onMenu,
  });

  final XrayController xray;
  final Subscription sub;
  final bool pinging;
  final Future<void> Function() onUpdate;
  final VoidCallback onPing;
  final VoidCallback onPrune;
  final VoidCallback onToggleBalancer;
  final void Function(String value) onMenu;

  @override
  State<_SubBand> createState() => _SubBandState();
}

class _SubBandState extends State<_SubBand> {
  /// The actions row's Update busy state (the name row's
  /// _BusyRefreshButton owns its own; the page-level guard
  /// keeps the two from stacking a second fetch).
  bool _updateBusy = false;

  Future<void> _runUpdate() async {
    if (_updateBusy) return;
    setState(() => _updateBusy = true);
    try {
      await widget.onUpdate();
    } finally {
      if (mounted) setState(() => _updateBusy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final xray = widget.xray;
    final sub = widget.sub;
    final count = xray.profilesOf(sub).length;
    final ago = _subUpdatedAgo(sub.lastUpdatedMs, AppLocalizations.of(context));
    final profiles = xray.profilesOf(sub);
    final health = sub.healthOf(profiles);
    final balancerOn = xray.settings.balancerGroupIds.contains(sub.id);
    // Build 2183 (W-CLOCKLEAK): the expiry math reads the
    // controller's UI clock (see XrayController.nowForUi) —
    // the wall clock live, a pinned instant in the
    // subscription goldens, so "expired" and "N days left"
    // are deterministic run to run.
    final nowSec = xray.nowForUi().millisecondsSinceEpoch ~/ 1000;
    final expired = sub.expireEpochSec > 0 && sub.expireEpochSec <= nowSec;
    final daysLeft = sub.remainingDaysAt(xray.nowForUi());
    const actionStyle = TextStyle(
      fontSize: Ember.fontSmall,
      fontWeight: FontWeight.w700,
      color: MapUi.body,
    );
    return DecoratedBox(
      decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: MapUi.line)),
      ),
      child: Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Name row: name + nodes count + refresh + ⋮.
            Row(
              children: [
                Expanded(
                  child: Text(
                    sub.name,
                    style: const TextStyle(
                      fontSize: Ember.fontHeadline,
                      color: MapUi.text,
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                Text(AppLocalizations.of(context).emberAccountsNodes((latDigits(count)).toString()), style: Ember.caption),
                const SizedBox(width: 4),
                _BusyRefreshButton(
                  tooltip: l.updateNow,
                  onRun: widget.onUpdate,
                ),
                SizedBox(
                  width: 48,
                  height: 48,
                  child: PopupMenuButton<String>(
                    padding: EdgeInsets.zero,
                    icon: const Icon(
                      Icons.more_vert_rounded,
                      color: Ember.faint,
                      size: 20,
                    ),
                    color: Ember.card,
                    onSelected: widget.onMenu,
                    itemBuilder: (_) => [
                       PopupMenuItem(
                        value: 'fastest',
                        child: Text(AppLocalizations.of(context).emberAccountsKeepOnlyTheFastestu2026),
                      ),
                       PopupMenuItem(
                        value: 'qr',
                        child: Text(AppLocalizations.of(context).emberAccountsShareAsQrCode),
                      ),
                       PopupMenuItem(
                        value: 'edit',
                        child: Text(AppLocalizations.of(context).emberAccountsEditSubscriptionu2026),
                      ),
                       PopupMenuItem(
                        value: 'copyurl',
                        child: Text(AppLocalizations.of(context).emberAccountsCopySubscriptionUrl),
                      ),
                       PopupMenuItem(
                        value: 'export',
                        child: Text(AppLocalizations.of(context).emberAccountsExportThisGroup),
                      ),
                      PopupMenuItem(
                        value: 'autoupdate',
                        child: Row(
                          children: [
                            Expanded(child: Text(l.subAutoUpdate)),
                            if (sub.autoUpdate)
                              const Icon(
                                Icons.check_rounded,
                                size: 17,
                                color: Ember.orange,
                              ),
                          ],
                        ),
                      ),
                      PopupMenuItem(
                        value: 'delete',
                        child: Text(
                          l.deleteSubscription,
                          style: const TextStyle(color: Ember.red),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            // Updated/health line, days-left at the right
            // when the subscription carries an expiry.
            Row(
              children: [
                Expanded(
                  child: Text.rich(
                    TextSpan(
                      children: [
                        if (ago.isNotEmpty)
                          TextSpan(text: ago, style: Ember.caption),
                        if (health.tested > 0) ...[
                          if (ago.isNotEmpty)
                            TextSpan(text: ' · ', style: Ember.caption),
                          TextSpan(
                            text: health.dead
                                ? AppLocalizations.of(context).emberAccountsNoWorkingNodesEvery
                                // Build 2096 (post-2095 audit
                                // L9): the denominator is the
                                // TESTED count.
                                : AppLocalizations.of(context).emberAccountsOfTestedNodesWorking((latDigits(health.alive)).toString(), (latDigits(health.tested)).toString()),
                            style: Ember.caption.copyWith(
                              color: health.dead ? Ember.red : MapUi.pingGreen,
                            ),
                          ),
                        ],
                      ],
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                if (sub.expireEpochSec > 0)
                  Text(
                    expired
                        ? AppLocalizations.of(context).emberLabelExpired
                        : daysLeft > 0
                        ? l.daysLeft(latDigits(daysLeft))
                        : AppLocalizations.of(context).emberAccountsExpiresToday,
                    style: Ember.caption.copyWith(
                      color: sub.quotaLow ? Ember.red : null,
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 8),
            if (sub.totalBytes > 0) ...[
              // The 2dp bar of what is LEFT (remaining
              // fraction), then the one line carrying
              // used/total/left/expires.
              LinearProgressIndicator(
                value: (1 - sub.usedFraction).clamp(0.0, 1.0),
                minHeight: 2,
                backgroundColor: MapUi.line,
                // Build 2095 (feature 3): the bar turns red
                // in the low-quota state.
                color: sub.quotaLow ? Ember.red : Ember.orange,
              ),
              const SizedBox(height: 6),
              Text(
                AppLocalizations.of(context).emberAccountsOfUsedLeft((fmtBytes(sub.usedBytes)).toString(), (fmtBytes(sub.totalBytes)).toString(), (fmtBytes((sub.totalBytes - sub.usedBytes).clamp(0, sub.totalBytes))).toString(), (sub.expireEpochSec > 0 ? AppLocalizations.of(context).emberAccountsExpiresSuffix((DateTime.fromMillisecondsSinceEpoch(sub.expireEpochSec * 1000).toIso8601String().substring(0, 10)).toString()) : '').toString()),
                style: Ember.caption,
                overflow: TextOverflow.ellipsis,
              ),
              if (sub.quotaLow)
                Padding(
                  padding: const EdgeInsets.only(top: 3),
                  child: Text(
                    AppLocalizations.of(context).emberAccountsRunningLowRenewOr,
                    style: Ember.caption.copyWith(color: Ember.red),
                  ),
                ),
            ] else if (sub.expireEpochSec > 0) ...[
              // Build 2096 (post-2095 audit M17): an
              // expiry-only panel (expire but no total).
              Text(
                AppLocalizations.of(context).emberAccountsExpires((DateTime.fromMillisecondsSinceEpoch(sub.expireEpochSec * 1000).toIso8601String().substring(0, 10)).toString()),
                style: Ember.body,
                overflow: TextOverflow.ellipsis,
              ),
              if (sub.quotaLow)
                Padding(
                  padding: const EdgeInsets.only(top: 3),
                  child: Text(
                    AppLocalizations.of(context).emberAccountsRunningLowRenewOr,
                    style: Ember.caption.copyWith(color: Ember.red),
                  ),
                ),
            ] else
              Text(l.noUsageInfo, style: Ember.dimStyle),
            const SizedBox(height: 10),
            // Actions row: Update / Ping / Prune text
            // actions at the left; the Balancer label +
            // toggle pinned at the right edge. The button
            // cluster rides in an Expanded FittedBox
            // (scaleDown): a no-op at full width, and at
            // 360dp with text scale 2.0 the cluster scales
            // down instead of overflowing (the
            // build2145/2150 scale matrices caught the
            // plain Row overflowing by 77px there; a Wrap
            // shrink-wrapped and pulled Balancer off the
            // right edge — the fidelity captures caught
            // that in turn).
            Row(
              children: [
                Expanded(
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: Alignment.centerLeft,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        TextButton(
                          onPressed: _updateBusy
                              ? null
                              : () => unawaited(_runUpdate()),
                          style: TextButton.styleFrom(
                            padding: const EdgeInsets.symmetric(horizontal: 4),
                            minimumSize: const Size(0, 40),
                          ),
                          child: _updateBusy
                              ? const SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                    color: Ember.orange,
                                  ),
                                )
                              :  Text(
                                  AppLocalizations.of(context).emberAccountsUpdate,
                                  style: TextStyle(
                                    fontSize: Ember.fontSmall,
                                    fontWeight: FontWeight.w700,
                                    color: Ember.orange,
                                  ),
                                ),
                        ),
                        const SizedBox(width: 12),
                        TextButton(
                          onPressed: widget.onPing,
                          style: TextButton.styleFrom(
                            padding: const EdgeInsets.symmetric(horizontal: 4),
                            minimumSize: const Size(0, 40),
                          ),
                          child: Text(
                            widget.pinging ? AppLocalizations.of(context).emberLabelStop : AppLocalizations.of(context).pingLabel,
                            style: actionStyle,
                          ),
                        ),
                        const SizedBox(width: 12),
                        TextButton(
                          onPressed: widget.onPrune,
                          style: TextButton.styleFrom(
                            padding: const EdgeInsets.symmetric(horizontal: 4),
                            minimumSize: const Size(0, 40),
                          ),
                          child:  Text(AppLocalizations.of(context).emberAccountsPrune, style: actionStyle),
                        ),
                      ],
                    ),
                  ),
                ),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                     Text(
                      AppLocalizations.of(context).emberAccountsBalancer,
                      style: TextStyle(
                        fontSize: Ember.fontSmall,
                        color: MapUi.body,
                      ),
                    ),
                    const SizedBox(width: 8),
                    EmberToggle(
                      value: balancerOn,
                      onChanged: (_) => widget.onToggleBalancer(),
                    ),
                  ],
                ),
              ],
            ),
            // Build 2183 (per-sub ping render): the Best /
            // Last-ping summary this band's Ping records,
            // under the card's own actions — the approved
            // v5 design's "results under its own card".
            // The fields were written since build 2133 and
            // never read by any UI until now.
            const SizedBox(height: 8),
            Text(
              pingSummaryText(
                l,
                sub.bestPingName,
                sub.bestPingMs,
                sub.lastPingMs,
                // Build 2184 (Low 6): the same profiles the
                // rows/health line read, so the summary can
                // never say "Not tested yet" over tested rows.
                profiles: profiles,
              ),
              style: Ember.caption,
              overflow: TextOverflow.ellipsis,
            ),
          ],
        ),
      ),
    );
  }
}

/// The add-subscription sheet: a URL, an optional name.
///
/// Build 2050 (audit C-2/C-3, A-H8): failures surface IN the
/// sheet with the fetcher's specific words — and a certificate
/// failure offers the presented certificate to trust for this
/// subscription only, then retries with it pinned. The sheet
/// scrolls: form + presets + button overflowed short screens
/// before. The Advanced section carries the optional HWID,
/// fallback URL and extra request headers (audit F-H13; the
/// headers map landed in build 2051).
/// Build 2095 (third-pass audit 5-6): the cleartext
/// confirm, shared by the sheet's submit paths and named
/// for what the user is accepting.
Future<bool> confirmCleartextSubscription(BuildContext context) async {
  final ok = await showEmberConfirm(
    context,
    title: AppLocalizations.of(context).emberAccountsUnencryptedSubscription,
    message:
        AppLocalizations.of(context).emberAccountsThisSubscriptionAddressUses,
    confirmLabel: AppLocalizations.of(context).emberAccountsAddAnyway,
  );
  return ok == true;
}

Future<void> showAddSubscriptionSheet(
  BuildContext context,
  XrayController xray, {
  Subscription? existing,
}) async {
  final l = AppLocalizations.of(context);
  final editing = existing != null;
  // Build 2095 (V2Ray journey audit #4): edit mode pre-fills
  // every stored field — the sheet is the subscription's
  // only editor now.
  final url = TextEditingController(text: existing?.url ?? '');
  final name = TextEditingController(text: existing?.name ?? '');
  final hwid = TextEditingController(text: existing?.hwid ?? '');
  final fallbackUrl = TextEditingController(text: existing?.fallbackUrl ?? '');
  final headers = TextEditingController(
    text:
        existing?.customHeaders.entries
            .map((e) => '${e.key}: ${e.value}')
            .join('\n') ??
        '',
  );
  // Build 2095 (V2Ray journey audit #26): the certificate
  // pin is settable up-front, not only after a failed fetch
  // offers it.
  final certPin = TextEditingController(text: existing?.certPin ?? '');
  // Build 2105 (provider DNS): the subscription's own DNS for
  // its server hostnames, used at connect while the Provider
  // DNS switch is on.
  final dns = TextEditingController(text: existing?.dns ?? '');
  var busy = false;
  var showAdvanced = editing;
  String? errorText;
  String? offeredPin;
  await showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Ember.surface,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(26)),
    ),
    builder: (sheetContext) => StatefulBuilder(
      builder: (sheetContext, setSheetState) {
        // Parses the Advanced headers field (build 2051): a bad
        // line shows its error IN the sheet and aborts the add
        // — the fetch never runs with half-parsed headers.
        Map<String, String>? readHeaders() {
          final parsed = parseCustomHeaders(headers.text);
          if (parsed.error != null) {
            setSheetState(() => errorText = parsed.error);
            return null;
          }
          return parsed.headers;
        }

        return Padding(
          padding: EdgeInsets.fromLTRB(
            18,
            18,
            18,
            18 + MediaQuery.viewInsetsOf(sheetContext).bottom,
          ),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  editing ? AppLocalizations.of(context).emberAccountsEditSubscription : l.addSubscription,
                  style: Ember.heading,
                ),
                const SizedBox(height: 13),
                TextField(
                  controller: url,
                  style: Ember.body,
                  textDirection: TextDirection.ltr,
                  keyboardType: TextInputType.url,
                  decoration: emberField(context, 'https://\u2026'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: name,
                  style: Ember.body,
                  decoration: emberField(context, l.subNameHint),
                ),
                const SizedBox(height: 6),
                Align(
                  alignment: Alignment.centerLeft,
                  child: TextButton(
                    onPressed: busy
                        ? null
                        : () =>
                              setSheetState(() => showAdvanced = !showAdvanced),
                    child: Text(
                      showAdvanced ? AppLocalizations.of(context).emberAccountsAdvancedU25b4 : AppLocalizations.of(context).emberAccountsAdvancedU25be,
                      style: Ember.caption.copyWith(color: Ember.orange),
                    ),
                  ),
                ),
                if (showAdvanced) ...[
                  TextField(
                    controller: hwid,
                    style: Ember.body,
                    textDirection: TextDirection.ltr,
                    decoration: emberField(
                      context,
                      AppLocalizations.of(context).emberAccountsDeviceIdHwidOnly,
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: fallbackUrl,
                    style: Ember.body,
                    textDirection: TextDirection.ltr,
                    keyboardType: TextInputType.url,
                    decoration: emberField(
                      context,
                      AppLocalizations.of(context).emberAccountsFallbackUrlTriedWhen,
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: headers,
                    style: Ember.body,
                    textDirection: TextDirection.ltr,
                    keyboardType: TextInputType.multiline,
                    minLines: 2,
                    maxLines: 4,
                    decoration: emberField(
                      context,
                      AppLocalizations.of(context).emberAccountsExtraHeadersOnePer,
                    ),
                  ),
                  TextField(
                    controller: certPin,
                    style: Ember.body,
                    textDirection: TextDirection.ltr,
                    decoration: emberField(
                      context,
                      AppLocalizations.of(context).emberAccountsCertificatePinSha256,
                    ),
                  ),
                  const SizedBox(height: 10),
                  // Build 2105 (provider DNS): a DoH URL or a
                  // resolver address; used only while the
                  // Provider DNS switch (Settings) is on.
                  TextField(
                    controller: dns,
                    style: Ember.body,
                    textDirection: TextDirection.ltr,
                    keyboardType: TextInputType.url,
                    decoration: emberField(
                      context,
                      AppLocalizations.of(context).emberAccountsProviderDnsForThis,
                    ),
                  ),
                  const SizedBox(height: 6),
                ],
                if (errorText != null) ...[
                  const SizedBox(height: 8),
                  Container(
                    padding: const EdgeInsets.all(11),
                    decoration: BoxDecoration(
                      color: Ember.red.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(
                        color: Ember.red.withValues(alpha: 0.45),
                      ),
                    ),
                    child: Text(
                      errorText!,
                      style: Ember.caption.copyWith(color: Ember.text),
                    ),
                  ),
                ],
                if (offeredPin != null) ...[
                  const SizedBox(height: 10),
                  Text(
                    AppLocalizations.of(context).emberAccountsCertificateSha256((offeredPin).toString()),
                    style: Ember.caption,
                    textDirection: TextDirection.ltr,
                  ),
                  const SizedBox(height: 8),
                  EmberButton(
                    label: busy
                        ? l.working
                        : AppLocalizations.of(context).emberAccountsTrustThisCertificateAnd,
                    icon: Icons.verified_user_rounded,
                    onTap: busy
                        ? null
                        : () async {
                            final parsedHeaders = readHeaders();
                            if (parsedHeaders == null) return;
                            setSheetState(() => busy = true);
                            try {
                              if (editing) {
                                await xray.editSubscription(
                                  existing,
                                  name: name.text.trim(),
                                  url: url.text.trim(),
                                  certPin: offeredPin!,
                                  hwid: hwid.text.trim(),
                                  fallbackUrl: fallbackUrl.text.trim(),
                                  dns: dns.text.trim(),
                                  customHeaders: parsedHeaders,
                                  // The cleartext confirm was
                                  // given at this sheet's
                                  // submit (audit 5-6).
                                  allowCleartext: url.text.trim().startsWith(
                                    'http://',
                                  ),
                                );
                              } else {
                                await xray.addSubscription(
                                  url.text.trim(),
                                  name: name.text.trim(),
                                  certPin: offeredPin!,
                                  hwid: hwid.text.trim(),
                                  fallbackUrl: fallbackUrl.text.trim(),
                                  dns: dns.text.trim(),
                                  customHeaders: parsedHeaders,
                                  allowCleartext: url.text.trim().startsWith(
                                    'http://',
                                  ),
                                );
                              }
                              if (sheetContext.mounted) {
                                Navigator.of(sheetContext).pop();
                              }
                              if (context.mounted) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(
                                    content: Text(
                                      editing
                                          ? AppLocalizations.of(context).emberAccountsSubscriptionUpdated
                                          : l.subAdded,
                                    ),
                                  ),
                                );
                              }
                            } catch (e) {
                              if (sheetContext.mounted) {
                                setSheetState(() {
                                  busy = false;
                                  errorText = subFailureText2159(
                                    e,
                                    resilient:
                                        xray.settings.subResilientDownload,
                                    fallback: l.subUpdateFailed,
                                    host:
                                        Uri.tryParse(url.text.trim())?.host ??
                                        '',
                                  );
                                  offeredPin =
                                      e is SubFetchException &&
                                          e.kind ==
                                              SubFetchErrorKind.certificate
                                      ? e.certSha256
                                      : null;
                                });
                              }
                            }
                          },
                  ),
                ],
                if (!editing) ...[
                  const SizedBox(height: 14),
                  Text(AppLocalizations.of(context).emberAccountsFreeVerifiedPoolsV2go, style: Ember.heading),
                  const SizedBox(height: 5),
                  Text(
                    AppLocalizations.of(context).emberAccountsPublicConfigsTheV2go,
                    style: Ember.caption,
                  ),
                  const SizedBox(height: 9),
                  Wrap(
                    spacing: 7,
                    runSpacing: 7,
                    children: [
                      for (final preset in v2goPresets)
                        EmberChip(
                          label: preset.name.replaceFirst(AppLocalizations.of(context).emberAccountsV2goU2014, ''),
                          onTap: busy
                              ? null
                              : () => setSheetState(() {
                                  url.text = preset.url;
                                  name.text = preset.name;
                                }),
                        ),
                    ],
                  ),
                ],
                const SizedBox(height: 14),
                EmberButton(
                  label: busy
                      ? l.working
                      : editing
                      ? AppLocalizations.of(context).emberAccountsSaveChanges
                      : l.addSubscription,
                  icon: Icons.add_rounded,
                  onTap: busy
                      ? null
                      : () async {
                          // Build 2098 (post-2097 audit L21):
                          // an empty URL used to submit as a
                          // silent no-op — the tap looked dead.
                          if (url.text.trim().isEmpty) {
                            setSheetState(
                              () => errorText =
                                  AppLocalizations.of(context).emberAccountsEnterTheSubscriptionUrl,
                            );
                            return;
                          }
                          final parsedHeaders = readHeaders();
                          if (parsedHeaders == null) return;
                          // Build 2095 (audit 5-6): cleartext
                          // needs the explicit opt-in first.
                          var allowCleartext = false;
                          if (url.text.trim().startsWith('http://')) {
                            if (!await confirmCleartextSubscription(context)) {
                              return;
                            }
                            allowCleartext = true;
                          }
                          setSheetState(() {
                            busy = true;
                            errorText = null;
                            offeredPin = null;
                          });
                          try {
                            if (editing) {
                              await xray.editSubscription(
                                existing,
                                name: name.text.trim(),
                                url: url.text.trim(),
                                certPin: certPin.text.trim(),
                                hwid: hwid.text.trim(),
                                fallbackUrl: fallbackUrl.text.trim(),
                                dns: dns.text.trim(),
                                customHeaders: parsedHeaders,
                                allowCleartext: allowCleartext,
                              );
                            } else {
                              await xray.addSubscription(
                                url.text.trim(),
                                name: name.text.trim(),
                                certPin: certPin.text.trim(),
                                hwid: hwid.text.trim(),
                                fallbackUrl: fallbackUrl.text.trim(),
                                dns: dns.text.trim(),
                                customHeaders: parsedHeaders,
                                allowCleartext: allowCleartext,
                              );
                            }
                            if (sheetContext.mounted) {
                              Navigator.of(sheetContext).pop();
                            }
                            if (context.mounted) {
                              ScaffoldMessenger.of(context).showSnackBar(
                                SnackBar(
                                  content: Text(
                                    editing
                                        ? AppLocalizations.of(context).emberAccountsSubscriptionUpdated
                                        : l.subAdded,
                                  ),
                                ),
                              );
                            }
                          } catch (e) {
                            if (sheetContext.mounted) {
                              setSheetState(() {
                                busy = false;
                                // Build 2050 (audit C-2): the
                                // fetcher's specific words, in the
                                // sheet — never a generic failure.
                                errorText = subFailureText2159(
                                  e,
                                  resilient: xray.settings.subResilientDownload,
                                  fallback: l.subUpdateFailed,
                                  host:
                                      Uri.tryParse(url.text.trim())?.host ?? '',
                                );
                                offeredPin =
                                    e is SubFetchException &&
                                        e.kind == SubFetchErrorKind.certificate
                                    ? e.certSha256
                                    : null;
                              });
                            }
                          }
                        },
                ),
              ],
            ),
          ),
        );
      },
    ),
  );
  // Build 2092 (item 61): the sheet is closed — dispose its
  // controllers instead of leaking them per open (six since
  // build 2095 added the certificate pin).
  url.dispose();
  name.dispose();
  hwid.dispose();
  fallbackUrl.dispose();
  headers.dispose();
  certPin.dispose();
  dns.dispose();
}

/// Build 2092 (item 28): a refresh icon button that owns
/// its busy state — spinner + disabled while its run is in
/// flight, so a subscription refresh can never stack.
class _BusyRefreshButton extends StatefulWidget {
  const _BusyRefreshButton({required this.tooltip, required this.onRun});
  final String tooltip;
  final Future<void> Function() onRun;

  @override
  State<_BusyRefreshButton> createState() => _BusyRefreshButtonState();
}

class _BusyRefreshButtonState extends State<_BusyRefreshButton> {
  bool _busy = false;

  Future<void> _tap() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await widget.onRun();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => SizedBox(
    width: 48,
    height: 48,
    child: IconButton(
      padding: EdgeInsets.zero,
      tooltip: widget.tooltip,
      onPressed: _busy ? null : () => unawaited(_tap()),
      icon: _busy
          ? const SizedBox(
              width: 19,
              height: 19,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: Ember.orange,
              ),
            )
          : const Icon(Icons.refresh_rounded, size: 19, color: Ember.dim),
    ),
  );
}

/// Build 2092 (item 28): the Update-all ghost button with
/// its busy state wired (MapGhostButton's busy parameter
/// was never passed here).
class _UpdateAllButton extends StatefulWidget {
  const _UpdateAllButton({required this.label, required this.onRun});
  final String label;
  final Future<void> Function() onRun;

  @override
  State<_UpdateAllButton> createState() => _UpdateAllButtonState();
}

class _UpdateAllButtonState extends State<_UpdateAllButton> {
  bool _busy = false;

  Future<void> _tap() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await widget.onRun();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => MapGhostButton(
    icon: Icons.refresh_rounded,
    label: widget.label,
    busy: _busy,
    onTap: _busy ? null : () => unawaited(_tap()),
  );
}
