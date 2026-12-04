// The OLCRTC underlay form (build 2134): the SFU
// provider, transport, room and shared key the client is
// spawned with when OLCRTC is the selected underlay (see
// olcrtc_args.dart for the YAML config these become).
//
// The page states the deployment plainly: the client
// alone does nothing — an olcrtc server (`olcrtc` in
// `mode: srv`) must run on the user's own host, joined
// to the same room with the same key. Both sides meet
// inside a video call on the chosen service (Jitsi,
// Telemost or WBStream), and the tunnel rides the call.

import 'dart:async';
import '../../l10n/app_localizations.dart';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../xray/olcrtc_args.dart';
import '../../xray/olcrtc_platform.dart';
import '../../xray/xray_controller.dart';
import '../../xray/xray_models.dart';
import 'ember_format.dart';
import 'ember_theme.dart';
import 'map_widgets.dart';

Future<void> openOlcrtcSettings(BuildContext context, XrayController xray) =>
    Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => OlcrtcSettingsPage(xray: xray)),
    );

class OlcrtcSettingsPage extends StatefulWidget {
  const OlcrtcSettingsPage({super.key, required this.xray});
  final XrayController xray;

  @override
  State<OlcrtcSettingsPage> createState() => _OlcrtcSettingsPageState();
}

class _OlcrtcSettingsPageState extends State<OlcrtcSettingsPage> {
  final Map<String, TextEditingController> _fields = {};
  late String _provider = widget.xray.settings.olcrtcProvider;
  late String _transport = widget.xray.settings.olcrtcTransport;
  OlcrtcState _state = const OlcrtcState();
  bool _refreshing = false;
  bool _saving = false;
  bool _logExpanded = false;

  @override
  void initState() {
    super.initState();
    final s = widget.xray.settings;
    _field('room', s.olcrtcRoom);
    _field('key', s.olcrtcKey);
    _field('token', s.olcrtcToken);
    _field('dns', s.olcrtcDns);
    _field('link', '');
    _field('vp8Fps', s.olcrtcVp8Fps);
    _field('vp8Batch', s.olcrtcVp8Batch);
    _field('seiFps', s.olcrtcSeiFps);
    _field('seiBatch', s.olcrtcSeiBatch);
    _field('seiFrag', s.olcrtcSeiFrag);
    _field('seiAckMs', s.olcrtcSeiAckMs);
    _field('videoWidth', s.olcrtcVideoWidth);
    _field('videoHeight', s.olcrtcVideoHeight);
    _field('videoFps', s.olcrtcVideoFps);
    _field('videoCodec', s.olcrtcVideoCodec);
    _field('videoQrSize', s.olcrtcVideoQrSize);
    _field('videoQrRecovery', s.olcrtcVideoQrRecovery);
    _field('videoTileModule', s.olcrtcVideoTileModule);
    _field('videoTileRs', s.olcrtcVideoTileRs);
    unawaited(_refreshState());
  }

  @override
  void dispose() {
    for (final c in _fields.values) {
      c.dispose();
    }
    super.dispose();
  }

  TextEditingController _field(String key, String initial) =>
      _fields.putIfAbsent(key, () => TextEditingController(text: initial));

  String _v(String key) => _fields[key]?.text.trim() ?? '';

  void _set(String key, String value) {
    final c = _fields[key];
    if (c != null && c.text != value) c.text = value;
  }

  Future<void> _refreshState() async {
    if (mounted) setState(() => _refreshing = true);
    final st = await OlcrtcPlatform.state();
    if (mounted) {
      setState(() {
        _state = st;
        _refreshing = false;
      });
    }
  }

  /// Fills the whole form from a pasted `olcrtc://` link
  /// (upstream's client convention — see olcrtc_args.dart).
  void _applyLink() {
    final link = parseOlcrtcLink(_v('link'));
    if (link == null) {
      ScaffoldMessenger.of(context).showSnackBar(
         SnackBar(
          content: Text(
            AppLocalizations.of(context).emberOlcrtcSettingsPageThatIsNotA,
          ),
        ),
      );
      return;
    }
    // Route the link's transport parameters through the
    // settings-shaped applier on a THROWAWAY settings
    // object, then mirror them into this form's fields —
    // the stored settings change only on Save.
    final probe = XraySettings();
    applyOlcrtcLinkParams(probe, link);
    setState(() {
      _provider = link.provider;
      _transport = link.transport;
      _set('room', link.room);
      _set('key', link.key);
      _set('vp8Fps', probe.olcrtcVp8Fps);
      _set('vp8Batch', probe.olcrtcVp8Batch);
      _set('seiFps', probe.olcrtcSeiFps);
      _set('seiBatch', probe.olcrtcSeiBatch);
      _set('seiFrag', probe.olcrtcSeiFrag);
      _set('seiAckMs', probe.olcrtcSeiAckMs);
      _set('videoWidth', probe.olcrtcVideoWidth);
      _set('videoHeight', probe.olcrtcVideoHeight);
      _set('videoFps', probe.olcrtcVideoFps);
      _set('videoCodec', probe.olcrtcVideoCodec);
      _set('videoQrSize', probe.olcrtcVideoQrSize);
      _set('videoQrRecovery', probe.olcrtcVideoQrRecovery);
      _set('videoTileModule', probe.olcrtcVideoTileModule);
      _set('videoTileRs', probe.olcrtcVideoTileRs);
    });
    ScaffoldMessenger.of(context).showSnackBar(
       SnackBar(content: Text(AppLocalizations.of(context).emberOlcrtcSettingsPageLinkAppliedReviewAnd)),
    );
  }

  Future<void> _copyLink() async {
    if (!isOlcrtcKey(_v('key')) || _v('room').isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
         SnackBar(
          content: Text(AppLocalizations.of(context).emberOlcrtcSettingsPageFillInTheRoom),
        ),
      );
      return;
    }
    // The link is built from THIS FORM's values via a
    // throwaway settings object — nothing is saved or
    // mutated.
    final probe = XraySettings()
      ..olcrtcProvider = _provider
      ..olcrtcTransport = _transport
      ..olcrtcRoom = _v('room')
      ..olcrtcKey = _v('key')
      ..olcrtcVp8Fps = _v('vp8Fps')
      ..olcrtcVp8Batch = _v('vp8Batch')
      ..olcrtcSeiFps = _v('seiFps')
      ..olcrtcSeiBatch = _v('seiBatch')
      ..olcrtcSeiFrag = _v('seiFrag')
      ..olcrtcSeiAckMs = _v('seiAckMs')
      ..olcrtcVideoWidth = _v('videoWidth')
      ..olcrtcVideoHeight = _v('videoHeight')
      ..olcrtcVideoFps = _v('videoFps')
      ..olcrtcVideoCodec = _v('videoCodec')
      ..olcrtcVideoQrSize = _v('videoQrSize')
      ..olcrtcVideoQrRecovery = _v('videoQrRecovery')
      ..olcrtcVideoTileModule = _v('videoTileModule')
      ..olcrtcVideoTileRs = _v('videoTileRs');
    await Clipboard.setData(ClipboardData(text: buildOlcrtcLink(probe)));
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
         SnackBar(content: Text(AppLocalizations.of(context).emberOlcrtcSettingsPageOlcrtcLinkCopied)),
      );
    }
  }

  Future<void> _save() async {
    final complete = _v('room').isNotEmpty && isOlcrtcKey(_v('key'));
    if (!complete) {
      ScaffoldMessenger.of(context).showSnackBar(
         SnackBar(
          content: Text(
            AppLocalizations.of(context).emberOlcrtcSettingsPageFillInTheRoom2,
          ),
        ),
      );
      return;
    }
    if (_saving) return;
    setState(() => _saving = true);
    try {
      await widget.xray.saveOlcrtcSettings(
        provider: _provider,
        transport: _transport,
        room: _v('room'),
        key: _v('key'),
        token: _v('token'),
        dns: _v('dns'),
        params: {
          'vp8Fps': _v('vp8Fps'),
          'vp8Batch': _v('vp8Batch'),
          'seiFps': _v('seiFps'),
          'seiBatch': _v('seiBatch'),
          'seiFrag': _v('seiFrag'),
          'seiAckMs': _v('seiAckMs'),
          'videoWidth': _v('videoWidth'),
          'videoHeight': _v('videoHeight'),
          'videoFps': _v('videoFps'),
          'videoCodec': _v('videoCodec'),
          'videoQrSize': _v('videoQrSize'),
          'videoQrRecovery': _v('videoQrRecovery'),
          'videoTileModule': _v('videoTileModule'),
          'videoTileRs': _v('videoTileRs'),
        },
      );
      if (mounted) Navigator.of(context).pop();
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Widget _text(String key, String label, {String? hint}) => Padding(
    padding: const EdgeInsets.only(bottom: 11),
    child: TextField(
      controller: _fields[key],
      style: Ember.body,
      textDirection: TextDirection.ltr,
      onChanged: (_) => setState(() {}),
      decoration: emberField(context, hint ?? label).copyWith(
        labelText: label,
        labelStyle: const TextStyle(color: Ember.faint, fontSize: Ember.fontBody),
        floatingLabelStyle: const TextStyle(color: Ember.orange),
      ),
    ),
  );

  Widget _dropdown(
    String label,
    String value,
    List<(String, String)> options,
    ValueChanged<String> onChanged,
  ) => Padding(
    padding: const EdgeInsets.only(bottom: 11),
    child: Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
      decoration: BoxDecoration(
        color: Ember.field,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Ember.line),
      ),
      child: Row(
        children: [
          Text(label, style: Ember.dimStyle),
          const SizedBox(width: 12),
          Expanded(
            child: DropdownButton<String>(
              value: value,
              isExpanded: true,
              dropdownColor: Ember.card,
              underline: const SizedBox.shrink(),
              style: Ember.body,
              items: [
                for (final (v, name) in options)
                  DropdownMenuItem(value: v, child: Text(name)),
              ],
              onChanged: (v) {
                if (v != null) onChanged(v);
              },
            ),
          ),
        ],
      ),
    ),
  );

  Widget _section(String title, List<Widget> children) => Padding(
    padding: const EdgeInsets.only(bottom: 14),
    child: MapGlass(
        blur: false,
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: Ember.heading.copyWith(fontSize: Ember.fontTitle)),
          const SizedBox(height: 13),
          ...children,
        ],
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final keyOk = isOlcrtcKey(_v('key'));
    final complete = _v('room').isNotEmpty && keyOk;
    final roomHint = switch (_provider) {
      'jitsi' => AppLocalizations.of(context).emberOlcrtcSettingsPageFullRoomUrlE,
      'telemost' => AppLocalizations.of(context).emberOlcrtcSettingsPageRoomIdOrLink,
      _ => AppLocalizations.of(context).emberOlcrtcSettingsPageRoomIdFromWbstream,
    };
    final stateLine = !_state.available
        ? AppLocalizations.of(context).emberOlcrtcSettingsPageTheOlcrtcClientIs
        : _state.ready
        ? AppLocalizations.of(context).emberOlcrtcSettingsPageClientRunningTheCall((latDigits(olcrtcListenPort)).toString())
        : _state.running
        ? AppLocalizations.of(context).emberOlcrtcSettingsPageClientIsStartingJoining
        : _state.stage == 'error'
        ? AppLocalizations.of(context).emberDnsttSettingsPageClientStoppedUnexpectedly
        : AppLocalizations.of(context).emberOlcrtcSettingsPageClientIsNotRunning;
    return Scaffold(
      extendBodyBehindAppBar: true,
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
        title: Text(AppLocalizations.of(context).emberHomeOlcrtcSettings, style: Ember.heading),
        actions: [
          IconButton(
            onPressed: _saving ? null : () => unawaited(_save()),
            icon: _saving
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Ember.orange,
                    ),
                  )
                : const Icon(Icons.check_rounded, color: Ember.orange),
            tooltip: AppLocalizations.of(context).emberRuleBuilderPageSave,
          ),
        ],
      ),
      body: EmberBackground(
        child: ListenableBuilder(
          listenable: widget.xray,
          builder: (context, _) => ListView(
            padding: EdgeInsets.fromLTRB(18, MediaQuery.of(context).padding.top + kToolbarHeight + 6, 18, 24),
            children: [
              _section(AppLocalizations.of(context).emberOlcrtcSettingsPageHowOlcrtcWorks, [
                Text(
                  AppLocalizations.of(context).emberOlcrtcSettingsPageOlcrtcHidesTheTunnel((latDigits(olcrtcListenPort)).toString()),
                  style: Ember.caption,
                ),
              ]),
              _section(AppLocalizations.of(context).emberOlcrtcSettingsPageShareLink, [
                _text(
                  'link',
                  AppLocalizations.of(context).emberOlcrtcSettingsPageOlcrtcLink,
                  hint: AppLocalizations.of(context).emberOlcrtcSettingsPagePasteALinkTo,
                ),
                Row(
                  children: [
                    TextButton.icon(
                      style: TextButton.styleFrom(
                        minimumSize: const Size(0, 48),
                      ),
                      onPressed: _applyLink,
                      icon: const Icon(
                        Icons.download_rounded,
                        size: 16,
                        color: Ember.dim,
                      ),
                      label: Text(AppLocalizations.of(context).emberOlcrtcSettingsPageApplyLink, style: Ember.caption),
                    ),
                    TextButton.icon(
                      style: TextButton.styleFrom(
                        minimumSize: const Size(0, 48),
                      ),
                      onPressed: () => unawaited(_copyLink()),
                      icon: const Icon(
                        Icons.copy_rounded,
                        size: 16,
                        color: Ember.dim,
                      ),
                      label: Text(AppLocalizations.of(context).emberOlcrtcSettingsPageCopyMyLink, style: Ember.caption),
                    ),
                  ],
                ),
                Text(
                  AppLocalizations.of(context).emberOlcrtcSettingsPageCopyBuildsTheLink,
                  style: Ember.caption,
                ),
              ]),
              _section(AppLocalizations.of(context).emberLabelCall, [
                _dropdown(AppLocalizations.of(context).emberLabelProvider, _provider,  [
                  ('jitsi', 'Jitsi'),
                  ('telemost', AppLocalizations.of(context).emberOlcrtcSettingsPageYandexTelemost),
                  ('wbstream', 'WBStream'),
                ], (v) => setState(() => _provider = v)),
                _dropdown(AppLocalizations.of(context).emberAetherPagesTransport, _transport,  [
                  ('datachannel', AppLocalizations.of(context).emberOlcrtcSettingsPageDataChannel),
                  ('vp8channel', AppLocalizations.of(context).emberOlcrtcSettingsPageVp8VideoChannel),
                  ('seichannel', AppLocalizations.of(context).emberOlcrtcSettingsPageSeiVideoChannel),
                  ('videochannel', AppLocalizations.of(context).emberOlcrtcSettingsPageVideoChannelQrTile),
                ], (v) => setState(() => _transport = v)),
                _text('room', AppLocalizations.of(context).emberLabelRoom, hint: roomHint),
                _text(
                  'key',
                  AppLocalizations.of(context).emberOlcrtcSettingsPageSharedKey,
                  hint: AppLocalizations.of(context).emberOlcrtcSettingsPage64HexDigitsSame,
                ),
                Text(
                  _v('key').isEmpty
                      ? AppLocalizations.of(context).emberOlcrtcSettingsPageTheSharedKeyIs
                      : keyOk
                      ? AppLocalizations.of(context).emberOlcrtcSettingsPageSharedKeyLooksValid
                      : AppLocalizations.of(context).emberDnsttSettingsPageNotAValidKey,
                  style: Ember.caption.copyWith(
                    color: _v('key').isNotEmpty && !keyOk
                        ? Ember.orange
                        : null,
                  ),
                ),
                const SizedBox(height: 11),
                _text(
                  'token',
                  AppLocalizations.of(context).emberOlcrtcSettingsPageProviderTokenOptional,
                  hint: AppLocalizations.of(context).emberOlcrtcSettingsPageOnlyForAccountsThat,
                ),
                _text(
                  'dns',
                  AppLocalizations.of(context).emberOlcrtcSettingsPageResolverForTheCall,
                  hint: AppLocalizations.of(context).emberOlcrtcSettingsPageDnsHint,
                ),
              ]),
              if (_transport == 'vp8channel')
                _section(AppLocalizations.of(context).emberOlcrtcSettingsPageVp8Channel, [
                  _text('vp8Fps', AppLocalizations.of(context).emberOlcrtcSettingsPageFpsBlankDefault),
                  _text('vp8Batch', AppLocalizations.of(context).emberOlcrtcSettingsPageFramesPerTickBlank),
                ]),
              if (_transport == 'seichannel')
                _section(AppLocalizations.of(context).emberOlcrtcSettingsPageSeiChannel, [
                  _text('seiFps', AppLocalizations.of(context).emberOlcrtcSettingsPageFpsBlankDefault),
                  _text('seiBatch', AppLocalizations.of(context).emberOlcrtcSettingsPageFramesPerTickBlank),
                  _text('seiFrag', AppLocalizations.of(context).emberOlcrtcSettingsPageFragmentSizeBytesBlank),
                  _text('seiAckMs', AppLocalizations.of(context).emberOlcrtcSettingsPageAckTimeoutMsBlank),
                ]),
              if (_transport == 'videochannel')
                _section(AppLocalizations.of(context).emberOlcrtcSettingsPageVideoChannel, [
                  _text('videoWidth', AppLocalizations.of(context).emberOlcrtcSettingsPageWidthPxBlankDefault),
                  _text('videoHeight', AppLocalizations.of(context).emberOlcrtcSettingsPageHeightPxBlankDefault),
                  _text('videoFps', AppLocalizations.of(context).emberOlcrtcSettingsPageFpsBlankDefault),
                  _text(
                    'videoCodec',
                    AppLocalizations.of(context).emberOlcrtcSettingsPageCodecQrcodeOrTile,
                  ),
                  _text('videoQrSize', AppLocalizations.of(context).emberOlcrtcSettingsPageQrFragmentSizeBlank),
                  _text(
                    'videoQrRecovery',
                    AppLocalizations.of(context).emberOlcrtcSettingsPageQrRecoveryLowMedium,
                  ),
                  _text('videoTileModule', AppLocalizations.of(context).emberOlcrtcSettingsPageTileSizePxTile),
                  _text('videoTileRs', AppLocalizations.of(context).emberOlcrtcSettingsPageTileParityTileOnly),
                ]),
              _section(AppLocalizations.of(context).emberLabelClient, [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(child: Text(stateLine, style: Ember.caption)),
                    if (_refreshing)
                      const Padding(
                        padding: EdgeInsets.all(12),
                        child: SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: Ember.orange,
                          ),
                        ),
                      )
                    else
                      IconButton(
                        onPressed: () => unawaited(_refreshState()),
                        icon: const Icon(
                          Icons.refresh_rounded,
                          size: 18,
                          color: MapUi.dim,
                        ),
                        tooltip: AppLocalizations.of(context).emberLabelRefresh,
                      ),
                  ],
                ),
                if (_state.logTail.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  Text(
                    _state.logTail,
                    style: Ember.caption,
                    maxLines: _logExpanded ? null : 6,
                    overflow: _logExpanded
                        ? TextOverflow.visible
                        : TextOverflow.ellipsis,
                  ),
                  Row(
                    children: [
                      TextButton.icon(
                        style: TextButton.styleFrom(
                          minimumSize: const Size(0, 48),
                        ),
                        onPressed: () async {
                          await Clipboard.setData(
                            ClipboardData(text: _state.logTail),
                          );
                          if (context.mounted) {
                            ScaffoldMessenger.of(context).showSnackBar(
                               SnackBar(
                                content: Text(AppLocalizations.of(context).emberDnsttSettingsPageClientLogCopied),
                              ),
                            );
                          }
                        },
                        icon: const Icon(
                          Icons.copy_rounded,
                          size: 16,
                          color: Ember.dim,
                        ),
                        label: Text(AppLocalizations.of(context).emberDnsttSettingsPageCopy, style: Ember.caption),
                      ),
                      TextButton.icon(
                        style: TextButton.styleFrom(
                          minimumSize: const Size(0, 48),
                        ),
                        onPressed: () =>
                            setState(() => _logExpanded = !_logExpanded),
                        icon: Icon(
                          _logExpanded
                              ? Icons.expand_less_rounded
                              : Icons.expand_more_rounded,
                          size: 16,
                          color: Ember.dim,
                        ),
                        label: Text(
                          _logExpanded ? AppLocalizations.of(context).emberSettingsShowLess : AppLocalizations.of(context).emberSettingsShowMore,
                          style: Ember.caption,
                        ),
                      ),
                    ],
                  ),
                ],
                const SizedBox(height: 4),
                Text(
                  complete
                      ? AppLocalizations.of(context).emberOlcrtcSettingsPageReadyTheNextV2ray
                      : AppLocalizations.of(context).emberOlcrtcSettingsPageFillInTheRoom3,
                  style: Ember.caption,
                ),
              ]),
            ],
          ),
        ),
      ),
    );
  }
}
