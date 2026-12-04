/// Build 2159 (B11): the 'Assistant diagnostics' page —
/// binds lib/assistant/assistant_functions.dart's pure
/// AssistantFunctions layer to the tree's real seams:
///
/// - staged check: lib/net/probe.dart (resolveFirstIp for
///   the DNS stage, tcpProbe for TCP, tlsProbe for TLS) and
///   a plain HTTPS request for the HTTP stage;
/// - exit info: the Xray controller's exitInfo (the same
///   exit machinery the Settings diagnostics read) for the
///   tunnel direction, a direct Cloudflare trace fetch for
///   the direct direction;
/// - exit list: the Xray controller's profiles;
/// - switch: XrayController.select + connect — the same
///   callable surface the shell's own toggles drive.
///
/// The two opt-ins live in AppSettings
/// (assistantReadsAllowed / assistantChangesAllowed, both
/// DEFAULT OFF). The page shows both states honestly: when
/// an opt-in is off it says so and points to Settings, and
/// the module's own gates refuse plainly besides.
library;

import 'dart:convert';
import '../../l10n/app_localizations.dart';
import 'dart:io';

import 'package:flutter/material.dart';

import '../../app_settings.dart';
import '../../assistant/assistant_functions.dart';
import '../../net/probe.dart' as probe;
import '../../xray/xray_controller.dart';

/// Build 2159 (B11): builds the live AssistantFunctions over
/// [xray]'s seams and [settings]' opt-ins. Top-level so the
/// binding is testable without the page.
AssistantFunctions buildAssistantFunctions({
  required XrayController xray,
  required AppSettings settings,
}) {
  return AssistantFunctions(
    permissions: AssistantPermissions(
      readsAllowed: settings.assistantReadsAllowed,
      changesAllowed: settings.assistantChangesAllowed,
    ),
    dnsProbe: (host) async => await probe.resolveFirstIp(host) != null,
    tcpProbe: (host, port) async =>
        (await probe.tcpProbe(host, port)).ok,
    tlsProbe: (host, port) async =>
        (await probe.tlsProbe(host, host)).ok,
    httpProbe: (host) async {
      final client = HttpClient();
      try {
        final request = await client
            .getUrl(Uri.https(host, '/'))
            .timeout(const Duration(seconds: 6));
        final response = await request.close().timeout(
          const Duration(seconds: 6),
        );
        return response.statusCode;
      } catch (_) {
        return null;
      } finally {
        client.close(force: true);
      }
    },
    exitLookup: (direction) async {
      if (direction == ExitDirection.proxy) {
        final info = xray.exitInfo;
        if (info == null || info.ip.isEmpty) return null;
        return ExitSnapshot(
          ip: info.ip,
          countryCode: info.countryCode,
          countryName: info.displayName,
        );
      }
      // Direct: a Cloudflare trace fetched WITHOUT the
      // tunnel (a plain HttpClient — the app sets no proxy
      // on it), parsed for ip/loc.
      final client = HttpClient();
      try {
        final request = await client
            .getUrl(Uri.https('www.cloudflare.com', '/cdn-cgi/trace'))
            .timeout(const Duration(seconds: 6));
        final response = await request.close().timeout(
          const Duration(seconds: 6),
        );
        final body = await response
            .transform(utf8.decoder)
            .join()
            .timeout(const Duration(seconds: 6));
        final fields = <String, String>{};
        for (final line in body.split('\n')) {
          final eq = line.indexOf('=');
          if (eq > 0) fields[line.substring(0, eq)] = line.substring(eq + 1);
        }
        final ip = fields['ip'] ?? '';
        if (ip.isEmpty) return null;
        return ExitSnapshot(
          ip: ip,
          countryCode: (fields['loc'] ?? '').toUpperCase(),
          countryName: '',
        );
      } catch (_) {
        return null;
      } finally {
        client.close(force: true);
      }
    },
    exitLister: () async => [
      for (final p in xray.profiles)
        AssistantExit(
          id: p.id,
          name: p.name,
          countryCode: '',
          active: xray.sessionProfile?.id == p.id,
        ),
    ],
    switchPerformer: (exitId) async {
      for (final p in xray.profiles) {
        if (p.id != exitId) continue;
        try {
          xray.select(p);
          await xray.connect();
          return true;
        } catch (_) {
          return false;
        }
      }
      return false;
    },
  );
}

/// Build 2159 (B11): the page. [functions] is injectable for
/// tests; normally built from [xray] + [settings].
class AssistantPage extends StatefulWidget {
  const AssistantPage({
    super.key,
    required this.xray,
    required this.settings,
    this.functions,
  });

  final XrayController xray;
  final AppSettings settings;
  final AssistantFunctions? functions;

  @override
  State<AssistantPage> createState() => _AssistantPageState();
}

class _AssistantPageState extends State<AssistantPage> {
  final TextEditingController _host = TextEditingController(
    text: 'www.google.com',
  );
  String _output = '';
  bool _busy = false;

  AssistantFunctions get _functions =>
      widget.functions ??
      buildAssistantFunctions(xray: widget.xray, settings: widget.settings);

  @override
  void dispose() {
    _host.dispose();
    super.dispose();
  }

  Future<void> _run(Future<String> Function() action) async {
    setState(() {
      _busy = true;
      _output = '';
    });
    try {
      final text = await action();
      if (mounted) setState(() => _output = text);
    } on AssistantRefusal catch (e) {
      // The gate's plain refusal, verbatim.
      if (mounted) setState(() => _output = e.message);
    } catch (e) {
      if (mounted) setState(() => _output = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final reads = widget.settings.assistantReadsAllowed;
    final changes = widget.settings.assistantChangesAllowed;
    return Scaffold(
      appBar: AppBar(title:  Text(AppLocalizations.of(context).emberSettingsAssistantDiagnostics)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(
            reads
                ? AppLocalizations.of(context).emberAssistantPageAssistantReadsAreOn
                : AppLocalizations.of(context).emberAssistantPageAssistantReadsAreOff,
          ),
          const SizedBox(height: 8),
          Text(
            changes
                ? AppLocalizations.of(context).emberAssistantPageAssistantChangesAreOn
                : AppLocalizations.of(context).emberAssistantPageAssistantChangesAreOff,
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _host,
            decoration:  InputDecoration(
              labelText: AppLocalizations.of(context).emberAssistantPageHostToCheck,
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              FilledButton(
                onPressed: _busy
                    ? null
                    : () => _run(() async {
                        final check = await _functions.checkAddress(
                          _host.text.trim(),
                        );
                        return check.summary;
                      }),
                child:  Text(AppLocalizations.of(context).emberAssistantPageCheckAddress),
              ),
              OutlinedButton(
                onPressed: _busy
                    ? null
                    : () => _run(() async {
                        final both = await _functions
                            .exitInfoBothDirections();
                        final proxy = both.proxy;
                        final direct = both.direct;
                        return [
                          AppLocalizations.of(context).emberAssistantPageThroughTheTunnel((proxy?.line ?? AppLocalizations.of(context).emberAssistantPageNotMeasured).toString()),
                          AppLocalizations.of(context).emberAssistantPageDirect((direct?.line ?? AppLocalizations.of(context).emberAssistantPageNotMeasured).toString()),
                        ].join('\n');
                      }),
                child:  Text(AppLocalizations.of(context).emberAssistantPageExitInfo),
              ),
              OutlinedButton(
                onPressed: _busy
                    ? null
                    : () => _run(() async {
                        final exits = await _functions.listExits();
                        if (exits.isEmpty) return AppLocalizations.of(context).emberAssistantPageNoExits;
                        return exits
                            .map(
                              (e) =>
                                  '${e.name}${e.active ? AppLocalizations.of(context).emberAssistantPageActiveSuffix : ''}',
                            )
                            .join('\n');
                      }),
                child:  Text(AppLocalizations.of(context).emberAssistantPageListExits),
              ),
            ],
          ),
          if (_output.isNotEmpty) ...[
            const SizedBox(height: 16),
            SelectableText(_output),
          ],
        ],
      ),
    );
  }
}
