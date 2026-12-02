/// Build 2162 (item 10): the diagnostics-pull dialog —
/// opened from the Logs page ONLY while the
/// diagnosticsQrPull gate is on. It binds a dart:io
/// HttpServer to this device's LAN address on an ephemeral
/// port, serves ONLY the one-tap problem report at a
/// single 256-bit-token path (404 elsewhere — see
/// xray/diagnostics_qr.dart), shows the URL as a QR code
/// (the pairing.dart QrImageView pattern) for the other
/// device to pull, and closes the server when the dialog
/// is dismissed. Raw logs are never served.

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../../app_info.dart';
import '../../platform.dart';
import '../../xray/diagnostics_qr.dart';
import '../../xray/problem_report.dart';
import '../../xray/xray_controller.dart';
import 'ember_theme.dart';

Future<void> showDiagnosticsQrPullDialog(
  BuildContext context,
  XrayController xray,
) => showDialog<void>(
  context: context,
  builder: (_) => _DiagnosticsQrDialog(xray: xray),
);

class _DiagnosticsQrDialog extends StatefulWidget {
  const _DiagnosticsQrDialog({required this.xray});

  final XrayController xray;

  @override
  State<_DiagnosticsQrDialog> createState() => _DiagnosticsQrDialogState();
}

class _DiagnosticsQrDialogState extends State<_DiagnosticsQrDialog> {
  DiagnosticsQrServer? _server;
  String? _error;

  @override
  void initState() {
    super.initState();
    unawaited(_start());
  }

  Future<void> _start() async {
    final host = await lanAddress();
    if (!mounted) return;
    if (host == null) {
      setState(() => _error = 'No local network address was found.');
      return;
    }
    try {
      final server = await startDiagnosticsQrServer(
        host: host,
        payload: oneTapReportText(
          widget.xray.problemJournal,
          now: DateTime.now(),
          appLine: 'App $appVersion (build $appBuildNumber)',
        ),
      );
      if (!mounted) {
        await server.close();
        return;
      }
      setState(() => _server = server);
    } catch (_) {
      if (mounted) {
        setState(() => _error = 'The diagnostics server could not start.');
      }
    }
  }

  @override
  void dispose() {
    // The server's whole lifetime is this dialog: dismiss
    // it (any route — button, barrier, back) and it closes.
    final server = _server;
    _server = null;
    if (server != null) unawaited(server.close());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final server = _server;
    return AlertDialog(
      title: Text('Pull diagnostics', style: Ember.heading),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            // Fix round (W-6): the copy must not overclaim
            // anonymity — the report contains profile names
            // and failure reasons, and it travels the local
            // network in clear text. It also stops being
            // served after a few downloads or a few minutes,
            // even if this dialog stays open.
            'Scan this code from another device on the same '
            'network to pull the problem report. The report '
            'includes your profile names and failure reasons '
            '(never raw logs, addresses or passwords), and it '
            'is shared over the local network in clear text '
            'while this dialog is open — for at most '
            '4 downloads or 10 minutes.',
            style: Ember.caption,
          ),
          const SizedBox(height: 14),
          if (_error != null)
            Text(_error!, style: Ember.body)
          else if (server == null)
            const CircularProgressIndicator(color: Ember.orange)
          else ...[
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(18),
              ),
              child: QrImageView(
                data: server.url,
                version: QrVersions.auto,
                size: 220,
              ),
            ),
            const SizedBox(height: 12),
            SelectableText(
              server.url,
              style: Ember.caption.copyWith(fontFamily: 'monospace'),
              textAlign: TextAlign.center,
            ),
          ],
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Close'),
        ),
      ],
    );
  }
}
