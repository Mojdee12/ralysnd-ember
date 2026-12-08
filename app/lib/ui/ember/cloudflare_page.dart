/// Build 2175 (components 2, 6, 7): the Cloud tab — Ember's own
/// face (clean-room: no donor UI is copied) over the ported
/// Cloudflare account flow.
///
/// One screen, in order:
///   1. Accounts — add one (email + API token / Global API Key),
///      the add-time probe proving which scheme the credential
///      proves, and the account's verification state. The token
///      is sealed the moment it is saved and is never shown.
///   2. Warp identity relay — deploy / redeploy the relay worker
///      on the selected account, and its URL + version.
///   3. Deployers — the panel and worker deployers (MLM, Nahan,
///      BPB, EDG, SubGen, Edge Gateway, Spider, Nova, Netra,
///      Gozargah, DNS, VPN Gate relay, Gemini exit, MLM pool,
///      GST relay), each with its deployed URL / stale state.
///   4. Usage — the last 7 days of Workers invocations per script.
///
/// Every deploy needs an account; without one the deploy buttons
/// say so instead of failing silently.
library;

import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';

import '../../atomic_json_store.dart';
import '../../cloudflare/cf_usage.dart';
import '../../cloudflare/cloud_account.dart';
import '../../cloudflare/cloud_accounts.dart';
import '../../cloudflare/cloud_groups.dart';
import '../../cloudflare/cloudflare_http.dart';
import '../../cloudflare/combine_flow.dart';
import '../../cloudflare/deployers.dart';
import '../../cloudflare/panel_config_fetch.dart';
import '../../cloudflare/warp_id_relay.dart';
import '../../core/android_core.dart';
import '../../gst/gst_relay.dart';
import '../../l10n/app_localizations.dart';
import '../../xray/xray_controller.dart';
import 'cfdoctor_page.dart';
import 'arena_page.dart';
import 'cloud_group_page.dart';
import 'cloud_received_module.dart';
import 'ember_theme.dart';

Future<void> openCloudflarePage(
  BuildContext context, {
  XrayController? xray,
}) => Navigator.of(context).push(
  MaterialPageRoute(builder: (_) => CloudflarePage(xray: xray)),
);

class CloudflarePage extends StatefulWidget {
  const CloudflarePage({super.key, this.xray});

  /// The V2Ray controller, threaded from the entry point that has
  /// one (WARP settings / WARP home). Null hides the group page's
  /// "Send to V2Ray" section — never a dead button.
  final XrayController? xray;

  @override
  State<CloudflarePage> createState() => _CloudflarePageState();
}

class _CloudflarePageState extends State<CloudflarePage> {
  final _accounts = CloudAccounts();
  final _relay = WarpIdRelay();
  final _groupStore = CloudGroupStore();
  List<CloudAccount> _list = [];
  List<CloudGroup> _groups = [];
  CloudAccount? _selected;
  bool _busy = false;
  String? _error;
  String? _relayUrl;
  String? _deployStep;
  int _relayVersion = 0;
  List<Map<String, dynamic>> _usage = [];
  // Build 2178: the per-(script, status) breakdown behind the
  // usage line (donor CfUsage.failures) — what the error count is.
  List<CfFailure> _failures = [];
  // Build 2178 (review M3): the per-hour requests by status behind
  // the breakdown (donor CfUsage.hourly) — WHEN a failure started
  // is half the diagnosis. One summary line only, not a table.
  List<({String hour, Map<String, int> byStatus})> _hourly = [];
  bool _loadingUsage = false;
  // Build 2177 (W-A): which deployer detail is open, and which
  // panel is fetching configs (one at a time — the donor rows
  // disable themselves while busy).
  String? _expandedEngine;
  String? _fetchingCode;
  // Build 2178: the last deploy failure per engine, shown inside
  // that engine's detail row. A deploy that Cloudflare refused used
  // to leave only the transient top banner — scrolled away, the row
  // just showed no URL and the failure looked like a silent
  // nothing. The real API error now stays on the row that failed
  // until the next attempt or a success.
  final Map<String, String> _deployErrors = {};

  @override
  void initState() {
    super.initState();
    _refresh();
  }

  Future<void> _refresh() async {
    final list = await _accounts.load();
    final groups = await _groupStore.load();
    // B1: the relay address WITHOUT the sealed key — `base()`
    // returns `url/<32-hex-key>` and must never reach a build
    // path (the donor's screens never display it, ANR #870).
    final url = await _relay.relayUrl().catchError((_) => null);
    final version = await _relay.deployedVersion();
    if (!mounted) return;
    setState(() {
      _list = list;
      _groups = groups;
      _selected = list.isEmpty
          ? null
          : (list.firstWhere(
              (a) => a.accountId == _selected?.accountId,
              orElse: () => list.first,
            ));
      _relayUrl = url;
      _relayVersion = version;
    });
    if (_selected != null) {
      _loadUsage();
      // H8: the account's verification state is a live probe, not
      // a stored flag — refresh it on page load (and after add,
      // which also lands here via _refresh).
      unawaited(_checkAccountStatus(_selected!));
    }
  }

  /// H8: probe the selected account's subdomain (which proves
  /// verification) and refresh the rendered label from the saved
  /// account. Best-effort: a failed probe leaves the last known
  /// state rather than failing the page load.
  Future<void> _checkAccountStatus(CloudAccount account) async {
    try {
      await _accounts.checkAccountStatus(account);
    } catch (_) {
      return;
    }
    if (!mounted) return;
    final list = await _accounts.load();
    if (!mounted) return;
    setState(() {
      _list = list;
      final fresh = list.where((a) => a.accountId == account.accountId);
      if (fresh.isNotEmpty) _selected = fresh.first;
    });
  }

  Future<void> _loadUsage() async {
    final account = _selected;
    if (account == null) return;
    setState(() => _loadingUsage = true);
    try {
      final rows = await CfUsage().workersUsage(account, days: 7);
      if (mounted) setState(() => _usage = rows);
    } catch (_) {
      if (mounted) setState(() => _usage = []);
    } finally {
      if (mounted) setState(() => _loadingUsage = false);
    }
    // Build 2178: the breakdown over the SAME 7 days the usage line
    // covers, so it explains the errors shown — the donor's
    // failures() default is 6 hours, which would under-report them.
    // Best-effort and independent: a missing breakdown never fails
    // the usage line.
    try {
      final breakdown = await CfUsage().failures(account, hours: 24 * 7);
      if (mounted) setState(() => _failures = breakdown);
    } catch (_) {
      if (mounted) setState(() => _failures = []);
    }
    // Build 2178 (review M3): the hourly shape behind the
    // breakdown — WHEN the errors happened. Best-effort like the
    // breakdown; a missing hourly never fails the usage line.
    try {
      final hours = await CfUsage().hourly(account);
      if (mounted) setState(() => _hourly = hours);
    } catch (_) {
      if (mounted) setState(() => _hourly = []);
    }
  }

  Future<void> _addAccount() async {
    final email = TextEditingController();
    final token = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(AppLocalizations.of(context).cloudflareAddAccount),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: email,
              keyboardType: TextInputType.emailAddress,
              decoration: InputDecoration(
                labelText: AppLocalizations.of(context).cloudflareEmail,
              ),
            ),
            TextField(
              controller: token,
              obscureText: true,
              decoration: InputDecoration(
                labelText: AppLocalizations.of(context).cloudflareApiToken,
              ),
            ),
            const SizedBox(height: 8),
            Text(
              AppLocalizations.of(context).cloudflareAddAccountHint,
              style: Ember.caption,
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: Text(AppLocalizations.of(context).cancel),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(AppLocalizations.of(context).addAccount),
          ),
        ],
      ),
    );
    if (ok != true) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final added = await _accounts.addAccount(
        token.text.trim(),
        email.text.trim(),
      );
      if (!mounted) return;
      setState(() {
        _selected = added;
        _busy = false;
      });
      await _refresh();
    } on CloudflareApiException catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e.message;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e.toString();
        });
      }
    }
  }

  Future<void> _deployRelay() async {
    final account = _selected;
    if (account == null) return;
    setState(() {
      _busy = true;
      _error = null;
      _deployStep = null;
    });
    // M6: deploy progress is visible — the relay reports its
    // steps through `onStep` and the page renders the current one.
    final result = await _relay.deploy(
      account,
      onStep: (step) {
        if (mounted) setState(() => _deployStep = step);
      },
    );
    if (!mounted) return;
    setState(() {
      _busy = false;
      _deployStep = null;
    });
    if (!result.ok) {
      setState(() => _error = result.message);
      return;
    }
    await _refresh();
  }

  Future<void> _deploy(PanelDeployer deployer) async {
    final account = _selected;
    if (account == null) return;
    setState(() {
      _busy = true;
      _error = null;
      _deployErrors.remove(deployer.engine);
    });
    try {
      final ctx = DeployerContext(
        account: account,
        saveAccount: (a) => _accounts.update(a),
        loadAsset: (path) => DefaultAssetBundle.of(context).loadString(path),
      );
      await deployer.deploy(ctx);
      _deployErrors.remove(deployer.engine);
      await _refresh();
    } on CloudflareApiException catch (e) {
      if (mounted) {
        setState(() {
          _error = e.message;
          _deployErrors[deployer.engine] = e.message;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString();
          _deployErrors[deployer.engine] = e.toString();
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  // Build 2177 (W-A): "Get configs" for an installed panel.
  //
  // Donor `PanelRows` (PanelRows.kt): busy label while fetching,
  // file via `PanelConfigs.file`, toast "N configs received" on
  // success, "No configs came back." on empty, the error on
  // failure, and `onGroupsUpdated` after filing. No combine offer
  // is made here (the coordinator wires it after W-C lands).
  // Not-installed panels get no fetch row — the donor shows
  // Install instead, and the deploy button below already covers it.
  // BPB and the gateway codes have no row: the gateway fetch is
  // BLOCKED (see `PanelConfigFetcher.fetchGatewayConfigs`).
  static const Map<String, String> _fetchablePanels = <String, String>{
    'SPIDER': 'SPD',
    'NOVA': 'NVA',
    'NETRA': 'NTR',
    'GOZARGAH': 'GZG',
  };

  Future<void> _fetchConfigs(String code) async {
    final account = _selected;
    if (account == null || _fetchingCode != null) return;
    setState(() => _fetchingCode = code);
    try {
      final links = await PanelConfigFetcher().fetchPanelConfigs(account, code);
      final group = await filePanelGroup(
        _groupStore,
        accountId: account.id,
        engine: code,
        label: panelTitles[code] ?? code,
        links: links,
      );
      if (!mounted) return;
      if (group == null) {
        _toast('No configs came back.');
      } else {
        _toast('${links.length} configs received');
        // _refresh reloads the groups W-B's received module shows.
        await _refresh();
        // Build 2177 (coordinator wiring): donor `CombineCoach.offer` —
        // the offer appears where the configs arrived. The flow's own
        // dialog asks first; nothing is built unless the user says yes.
        // xray is required by the flow (testDelay); without it there is
        // no offer, silently.
        final xray = widget.xray;
        if (mounted && xray != null) {
          await openCombineFlow(context, group, xray: xray);
        }
      }
    } catch (e) {
      if (mounted) _toast(_fetchErrorText(e));
    } finally {
      if (mounted) setState(() => _fetchingCode = null);
    }
  }

  String _fetchErrorText(Object e) =>
      e is StateError ? e.message : e.toString();

  void _toast(String text) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(text)),
    );
  }

  Future<void> _deployGst() async {
    final account = _selected;
    if (account == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await deployGstRelayWorker(
        account,
        prefs: GstRelayPrefs(await _gstStore()),
        loadAsset: (path) => DefaultAssetBundle.of(context).loadString(path),
        saveAccount: (a) => _accounts.update(a),
      );
      await _refresh();
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  // The GST relay prefs live beside the relay's own prefs file
  // (`filesDir/warp/gst_relay.json`).
  Future<AtomicJsonStore> _gstStore() async {
    final filesDir = File(await AndroidCore.dataDir()).parent.path;
    return AtomicJsonStore(File('$filesDir/warp/gst_relay.json'));
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.cloudflareTitle, style: Ember.heading),
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
      ),
      body: EmberBackground(
        child: ListView(
          padding: EdgeInsets.fromLTRB(
            18,
            MediaQuery.of(context).padding.top + kToolbarHeight + 6,
            18,
            24,
          ),
          children: [
            if (_error != null)
              Container(
                padding: const EdgeInsets.all(12),
                margin: const EdgeInsets.only(bottom: 12),
                decoration: BoxDecoration(
                  color: Ember.field,
                  borderRadius: BorderRadius.circular(Ember.radiusControl),
                  border: Border.all(color: Ember.orange),
                ),
                child: Text(_error!, style: Ember.body),
              ),
            _section(l10n.cloudflareAccounts, [
              if (_list.isEmpty)
                Text(l10n.cloudflareNoAccount, style: Ember.body)
              else
                DropdownButton<CloudAccount>(
                  value: _selected,
                  isExpanded: true,
                  items: [
                    for (final a in _list)
                      DropdownMenuItem(value: a, child: Text('${a.name} — ${a.accountId}')),
                  ],
                  onChanged: (a) {
                    setState(() => _selected = a);
                    _loadUsage();
                  },
                ),
              const SizedBox(height: 8),
              FilledButton(
                onPressed: _busy ? null : _addAccount,
                child: Text(l10n.cloudflareAddAccount),
              ),
              if (_selected != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    '${l10n.cloudflareScheme}: ${_selected!.authScheme ?? l10n.cloudflareUnknown} · '
                    '${_selected!.isEmailVerified ? l10n.cloudflareVerified : l10n.cloudflareUnverified}',
                    style: Ember.caption,
                  ),
                ),
            ]),
            _section(l10n.cloudflareRelayTitle, [
              Text(
                _relayUrl ?? l10n.cloudflareRelayNotDeployed,
                style: Ember.body,
              ),
              if (_relayUrl != null)
                Text('${l10n.cloudflareVersion}: $_relayVersion', style: Ember.caption),
              if (_deployStep != null)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(_deployStep!, style: Ember.caption),
                ),
              const SizedBox(height: 8),
              FilledButton(
                onPressed: (_busy || _selected == null) ? null : _deployRelay,
                child: Text(l10n.cloudflareDeployRelay),
              ),
            ]),
            _section(l10n.cloudflareDeployers, [
              if (_selected == null)
                Text(l10n.cloudflareNeedAccount, style: Ember.body)
              else ...[
                for (final make in allDeployers)
                  _deployerRow(context, make()),
                _row(
                  context,
                  'GST relay',
                  _selected!.gstRelayWorkerUrl,
                  onTap: _busy ? null : _deployGst,
                ),
              ],
            ]),
            _section(l10n.cloudflareUsage, [
              if (_loadingUsage)
                const LinearProgressIndicator()
              else if (_usage.isEmpty)
                Text(l10n.cloudflareNoUsage, style: Ember.body)
              else
                for (final row in _usage) ...[
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 2),
                    child: Text(
                      '${row['scriptName']}: ${row['requests']} requests, ${row['errors']} errors',
                      style: Ember.body,
                    ),
                  ),
                  // Build 2178: the error breakdown (donor
                  // CfUsage.failures) — the aggregate line cannot
                  // say what class the errors are. Only non-success
                  // statuses are shown; a script with no errors
                  // gets no breakdown line.
                  for (final f in _failures.where(
                    (f) =>
                        f.script == row['scriptName'] &&
                        (f.status != 'success' || f.errors > 0),
                  ))
                    Padding(
                      padding: const EdgeInsets.only(left: 12, bottom: 2),
                      child: Text(
                        '${f.status}: ${f.requests} requests, '
                        '${f.errors} errors · ${f.subrequests} '
                        'subrequests · CPU p99 '
                        '${f.cpuP99.toStringAsFixed(1)} ms',
                        style: Ember.caption,
                      ),
                    ),
                ],
              // Build 2178 (review M3): the hourly summary (donor
              // CfUsage.hourly) — WHEN the errors happened. One
              // line: total non-success requests in the last 24
              // hours and the worst hour. Shown only when the
              // hourly data has any non-success request.
              if (_hourly.isNotEmpty)
                Builder(
                  builder: (context) {
                    var total = 0;
                    var worstHour = '';
                    var worst = 0;
                    for (final h in _hourly) {
                      var hourErr = 0;
                      h.byStatus.forEach((status, n) {
                        if (status != 'success') hourErr += n;
                      });
                      total += hourErr;
                      if (hourErr > worst) {
                        worst = hourErr;
                        worstHour = h.hour;
                      }
                    }
                    if (total <= 0) return const SizedBox.shrink();
                    return Padding(
                      padding: const EdgeInsets.only(top: 6),
                      child: Text(
                        'Errors in the last 24 hours: $total '
                        '(worst hour $worstHour: $worst)',
                        style: Ember.caption,
                      ),
                    );
                  },
                ),
            ]),
            // Build 2176: one entry row to the Cloudflare Doctor
            // (CFNet + CFDoctor diagnosis, user-initiated only).
            _section(l10n.cfnetDoctorTitle, [
              _row(
                context,
                l10n.cfnetDoctorTitle,
                l10n.cfnetDoctorSubtitle,
                onTap: () => openCfDoctorPage(context),
              ),
            ]),
            // Build 2177 (coordinator wiring, W-PANELTEST): the panel
            // race (donor Arena) — every installed panel on ONE clean
            // IP, the best one wins. User-initiated only; the page
            // degrades to copy-winner when xray is null. Strings are
            // hardcoded English like the Arena page itself (l10n gap,
            // recorded in the progress file).
            _section('Panel race', [
              _row(
                context,
                'Panel race',
                'Every panel on one clean IP — the best one wins.',
                onTap: () => openArenaPage(context, xray: widget.xray),
              ),
            ]),
            // Build 2177 (W-B): the Received-configs module, at
            // the page bottom. It hides itself when there are no
            // groups. The combine callback is NOT wired here:
            // W-C owns the combine flow and the coordinator wires
            // it — passing null hides the button rather than
            // shipping a dead one.
            CloudReceivedModule(
              accounts: _list,
              groups: _groups,
              onOpenGroup: _openGroup,
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _openGroup(String groupId) async {
    CloudGroup? group;
    for (final g in _groups) {
      if (g.id == groupId) {
        group = g;
        break;
      }
    }
    if (group == null) return;
    await Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => CloudGroupPage(
          group: group!,
          xray: widget.xray,
          store: _groupStore,
          onDeleted: _refresh,
          // Build 2177 (coordinator wiring): W-C's combine flow. Hidden
          // entirely when xray is null — never a dead button.
          onCombine: widget.xray == null
              ? null
              : () => openCombineFlow(context, group!, xray: widget.xray!),
        ),
      ),
    );
    if (mounted) await _refresh();
  }

  // Build 2177 (W-A): a deployer row expands to its detail — the
  // deploy/update button, and (installed fetchable panels only)
  // the "Get configs" row. Tapping the header toggles the detail;
  // deploying is the button inside, never the header tap.
  Widget _deployerRow(BuildContext context, PanelDeployer deployer) {
    final account = _selected!;
    final url = PanelBuild.workerUrl(account, deployer.engine);
    final stale = PanelBuild.isStale(account, deployer.engine);
    final installed = url != null && url.isNotEmpty;
    final expanded = _expandedEngine == deployer.engine;
    final code = _fetchablePanels[deployer.engine];
    final fetching = code != null && _fetchingCode == code;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _row(
            context,
            deployer.engine,
            url,
            trailing: stale
                ? AppLocalizations.of(context).cloudflareUpdateAvailable
                : null,
            onTap: () => setState(() {
              _expandedEngine = expanded ? null : deployer.engine;
            }),
          ),
          if (expanded)
            Container(
              margin: const EdgeInsets.only(top: 4),
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
              decoration: BoxDecoration(
                color: Ember.field,
                borderRadius: BorderRadius.circular(Ember.radiusControl),
                border: Border.all(color: MapUi.line),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextButton(
                    onPressed: _busy ? null : () => _deploy(deployer),
                    child: Text(
                      installed
                          ? 'Update on Cloudflare'
                          : 'Install on Cloudflare',
                    ),
                  ),
                  // Build 2178: the last deploy failure, on the row
                  // that failed — the real Cloudflare error, kept
                  // until the next attempt or a success.
                  if (_deployErrors[deployer.engine] != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Text(
                        _deployErrors[deployer.engine]!,
                        style: Ember.body,
                      ),
                    ),
                  if (installed && code != null) ...[
                    const Divider(height: 1),
                    InkWell(
                      onTap: (fetching || _busy)
                          ? null
                          : () => _fetchConfigs(code),
                      borderRadius:
                          BorderRadius.circular(Ember.radiusControl),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 12),
                        child: Row(
                          children: [
                            const Icon(
                              Icons.download_rounded,
                              color: Ember.dim,
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Text(
                                fetching
                                    ? 'Getting the configs…'
                                    : 'Get configs',
                                style: Ember.body,
                              ),
                            ),
                            if (fetching)
                              const SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _row(
    BuildContext context,
    String title,
    String? url, {
    String? trailing,
    VoidCallback? onTap,
  }) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(Ember.radiusControl),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          decoration: BoxDecoration(
            color: Ember.field,
            borderRadius: BorderRadius.circular(Ember.radiusControl),
            border: Border.all(color: MapUi.line),
          ),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: Ember.body),
                    if (url != null && url.isNotEmpty)
                      Text(url, style: Ember.caption),
                    if (trailing != null)
                      Text(trailing, style: Ember.caption),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right_rounded, color: Ember.dim),
            ],
          ),
        ),
      ),
    );
  }

  Widget _section(String title, List<Widget> children) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: Ember.heading),
          const SizedBox(height: 8),
          ...children,
        ],
      ),
    );
  }
}
