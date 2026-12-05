/// The Tor engine's pages (build 2172, mode 9, DEFAULT
/// OFF): the home (hero status word, transport selector,
/// tunnel-mode choice, links to the bridge editor and the
/// log view), the Servers-tab stand-in (Tor picks its own
/// relays), and the About view carrying the §4 credit line.
///
/// Composition follows the other faces: a LayoutBuilder
/// page height and the 2170 fit-by-construction rule — the
/// essential block (hero + status line + transport panel)
/// is budgeted from its real metrics and the top gap takes
/// only the room that remains (emberHomeFitGap), so the
/// whole essential block sits in the first viewport at
/// scroll offset 0 at 411×914 and 360×740, font 1.0 and 1.3.

import 'package:flutter/material.dart';

import '../../l10n/app_localizations.dart';
import '../../tor/tor_controller.dart';
import 'ember_format.dart';
import 'ember_theme.dart';
import 'map_widgets.dart';

class TorHomePage extends StatelessWidget {
  const TorHomePage({super.key, required this.tor, this.onPowerTap});

  final TorController tor;

  /// The shell's power closure (the EmberHome pattern):
  /// the connect/disconnect button drives the same toggle
  /// as the bottom bar's capsule.
  final VoidCallback? onPowerTap;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final state = tor.state;
    final connected = tor.connected;
    final connecting = tor.connecting;
    final heroWord = connected
        ? l.emberHomeConnected
        : connecting
        ? l.stateConnecting.replaceAll('…', '')
        : l.emberHomeDisconnected;
    return LayoutBuilder(
      builder: (context, constraints) {
        final scale = MediaQuery.textScalerOf(context).scale(1);
        // The essential composition's real metrics:
        // micro label (11 sp tracked) + gap + hero (54 sp,
        // natural leading ≈1.05 → 56.7) + gap + status line
        // (11 sp × 1.3) + gap + the panel (padding 32 +
        // transport label 14.3 + gap 10 + chips + gap 14 +
        // mode row 20 + mode subtitle + gap 12 + connect
        // button 48) + page padding 12 + 8. The chips Wrap:
        // six chips ≈374 logical px wide at scale 1 — on a
        // narrow panel they take TWO rows (the 2172 matrix
        // caught a one-row budget clipping the button at
        // 360×740 / font 1.3), and the mode subtitle wraps
        // to two lines on the narrowest, largest-font cell.
        final inner = constraints.maxWidth - 64;
        // Chip rows by greedy packing of conservative chip
        // widths (label chars × 0.62 em at 14 sp + 26 of
        // padding/border): the Wrap's row count is a
        // packing outcome, not a constant — at 360 wide /
        // font 1.3 the six chips take THREE rows (measured),
        // and an under-budget here clips the connect button
        // below the fold (the 2172 matrix's finding).
        final charW = 0.62 * 14 * scale;
        var chipRows = 1;
        var rowW = 0.0;
        for (final chars in [6, 9, 5, 9, 4, 12]) {
          final w = chars * charW + 26;
          if (rowW > 0 && rowW + 6 + w > inner) {
            chipRows++;
            rowW = w;
          } else {
            rowW = rowW == 0 ? w : rowW + 6 + w;
          }
        }
        final chipRowH = 18 * scale + 16;
        final chipsH = chipRows * chipRowH + (chipRows - 1) * 6;
        final subLines = inner < 330 && scale > 1.15 ? 2 : 1;
        // The hero word wraps to two lines on the narrow,
        // large-font cell (measured: 'Connected' at 360 /
        // font 1.3) — budget both lines there.
        final heroLines = scale > 1.15 && constraints.maxWidth < 380 ? 2 : 1;
        final composition =
            12 +
            16.1 * scale +
            6 +
            56.7 * scale * heroLines +
            8 +
            14.3 * scale +
            16 +
            (32 +
                14.3 * scale +
                10 +
                chipsH +
                14 +
                30 * scale +
                subLines * 14.3 * scale +
                12 +
                48) +
            8;
        final topGap = emberHomeFitGap(constraints.maxHeight, composition);
        return ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          children: [
            SizedBox(height: topGap),
            Text(
              l.emberTorName.toUpperCase(),
              style: Ember.microLabelOrange,
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 6),
            Text(
              heroWord,
              style: Ember.hero.copyWith(
                color: connected ? Ember.orange : Ember.text,
              ),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 8),
            Text(
              connected
                  ? l.emberTorConnectedVia(state.transport)
                  : connecting
                  ? (state.bootstrap >= 100
                        ? l.emberTorBootstrapDone
                        : l.emberTorBootstrap(
                            latDigits(state.bootstrap),
                          ))
                  : l.emberTorUdpNote,
              style: Ember.caption,
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 16),
            _TorPanel(tor: tor, onPowerTap: onPowerTap),
            if (tor.lastError != null && !connected) ...[
              const SizedBox(height: 12),
              Text(
                tor.lastError!,
                style: Ember.caption.copyWith(color: Ember.red),
                textAlign: TextAlign.center,
              ),
            ],
            const SizedBox(height: 12),
            _TorRow(
              icon: Icons.edit_note_outlined,
              title: l.emberTorCustomBridges,
              subtitle: l.emberTorCustomBridgesSub,
              onTap: () => Navigator.of(context).push(
                MaterialPageRoute(builder: (_) => TorBridgesPage(tor: tor)),
              ),
            ),
            _TorRow(
              icon: Icons.receipt_long_outlined,
              title: l.emberTorLog,
              subtitle: l.emberTorLogSub,
              onTap: () => Navigator.of(context).push(
                MaterialPageRoute(builder: (_) => TorLogPage(tor: tor)),
              ),
            ),
          ],
        );
      },
    );
  }
}

/// The essential panel: transport selector chips, the
/// full-tunnel / proxy-only choice, and the connect button.
class _TorPanel extends StatelessWidget {
  const _TorPanel({required this.tor, this.onPowerTap});

  final TorController tor;
  final VoidCallback? onPowerTap;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final connected = tor.connected;
    final running = tor.state.running || tor.connecting;
    final transports = <(String, String)>[
      ('direct', l.emberTorDirect),
      ('webtunnel', 'WebTunnel'),
      ('obfs4', 'obfs4'),
      ('snowflake', 'Snowflake'),
      ('meek', 'meek'),
      ('custom', l.emberTorCustom),
    ];
    return Container(
      decoration: BoxDecoration(
        color: MapUi.card,
        border: Border.all(color: MapUi.line),
        borderRadius: MapUi.panelBorder,
      ),
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(l.emberTorTransport, style: Ember.caption),
          const SizedBox(height: 10),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final (id, label) in transports)
                InkWell(
                  onTap: running ? null : () => tor.setTransport(id),
                  borderRadius: BorderRadius.circular(999),
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 11,
                      vertical: 7,
                    ),
                    decoration: BoxDecoration(
                      color: const Color(0xFF141518),
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(
                        color: tor.transport == id
                            ? Ember.orange
                            : MapUi.line,
                      ),
                    ),
                    child: Text(
                      label,
                      style: TextStyle(
                        fontSize: Ember.fontSmall,
                        color: tor.transport == id ? Ember.orange : MapUi.dim,
                      ),
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: Text(
                  tor.vpnMode ? l.emberTorFullTunnel : l.emberTorProxyOnly,
                  style: Ember.body,
                ),
              ),
              MapToggle(
                value: tor.vpnMode,
                onChanged: running ? (_) {} : (v) => tor.setVpnMode(v),
              ),
            ],
          ),
          Text(
            tor.vpnMode
                ? l.emberTorFullTunnelSub
                : l.emberTorProxyOnlySub(
                    latDigits(tor.state.socksPort == 0 ? 9050 : tor.state.socksPort),
                  ),
            style: Ember.caption,
          ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            height: 48,
            child: FilledButton(
              onPressed: onPowerTap,
              style: FilledButton.styleFrom(
                backgroundColor: connected ? MapUi.card : Ember.orange,
                foregroundColor: connected ? Ember.text : Colors.black,
              ),
              child: Text(
                connected || running ? l.emberTorDisconnect : l.emberTorConnect,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _TorRow extends StatelessWidget {
  const _TorRow({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Row(
          children: [
            Icon(icon, size: 22, color: Ember.orange),
            const SizedBox(width: 11),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, style: Ember.body),
                  Text(subtitle, style: Ember.caption),
                ],
              ),
            ),
            const Icon(Icons.chevron_right, size: 20, color: MapUi.dim),
          ],
        ),
      ),
    );
  }
}

/// The custom bridge-lines editor (paste-only: the tree's
/// QR scanner page is private to the share/import flow and
/// offers no reusable arbitrary-text scan surface — build
/// 2172 records this as the reason, rather than faking a
/// second scanner). Lines are secrets: stored only in the
/// app-private tor store, never logged.
class TorBridgesPage extends StatefulWidget {
  const TorBridgesPage({super.key, required this.tor});

  final TorController tor;

  @override
  State<TorBridgesPage> createState() => _TorBridgesPageState();
}

class _TorBridgesPageState extends State<TorBridgesPage> {
  late final TextEditingController _text = TextEditingController(
    text: widget.tor.customBridges.join('\n'),
  );

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return Scaffold(
      backgroundColor: MapUi.baseBottom,
      appBar: AppBar(
        title: Text(l.emberTorCustomBridges),
        actions: [
          TextButton(
            onPressed: () async {
              await widget.tor.setCustomBridges(_text.text);
              if (context.mounted) Navigator.of(context).pop();
            },
            child: Text(l.save),
          ),
        ],
      ),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(l.emberTorCustomBridgesSub, style: Ember.caption),
            const SizedBox(height: 12),
            Expanded(
              child: TextField(
                controller: _text,
                maxLines: null,
                expands: true,
                style: Ember.body.copyWith(fontFamily: 'monospace'),
                decoration: InputDecoration(
                  hintText: l.emberTorCustomBridgesHint,
                  border: const OutlineInputBorder(),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// The Tor log view: the host's bounded notice ring,
/// bridge lines redacted by default (plan §3.5) — there is
/// no unredacted view.
class TorLogPage extends StatelessWidget {
  const TorLogPage({super.key, required this.tor});

  final TorController tor;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return Scaffold(
      backgroundColor: MapUi.baseBottom,
      appBar: AppBar(title: Text(l.emberTorLog)),
      body: ListenableBuilder(
        listenable: tor,
        builder: (context, _) {
          final log = tor.redactedLog;
          return SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: SelectableText(
              log.isEmpty ? '—' : log,
              style: Ember.body.copyWith(fontFamily: 'monospace'),
            ),
          );
        },
      ),
    );
  }
}

/// The Servers-tab stand-in for mode 9: Tor has no server
/// list — it picks its own relays (the single-engine-face
/// tab behaviour, like URnetwork's list-state view).
class TorServersView extends StatelessWidget {
  const TorServersView({super.key, required this.tor});

  final TorController tor;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Text(l.emberTorServersBody, style: Ember.body),
    );
  }
}

/// The About-tab view for mode 9, carrying the adjusted
/// §4 credit line (pf2172 RESULT.md §3, verbatim).
class TorAboutView extends StatelessWidget {
  const TorAboutView({super.key, required this.tor});

  final TorController tor;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(l.emberTorName, style: Ember.heading),
          const SizedBox(height: 8),
          Text(l.emberTorAboutBody, style: Ember.body),
          const SizedBox(height: 8),
          Text(l.emberTorUdpNote, style: Ember.caption),
        ],
      ),
    );
  }
}
