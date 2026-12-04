import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/app_info.dart';
import 'package:firefox_vpn/app_settings.dart';
import 'package:firefox_vpn/core/core_api.dart';
import 'package:firefox_vpn/core/core_controller.dart';
import 'package:firefox_vpn/core/models.dart';
import 'package:firefox_vpn/core/tun_service.dart';
import 'package:firefox_vpn/core/updates.dart';
import 'package:firefox_vpn/desktop/close_dialog.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/app.dart';
import 'package:firefox_vpn/ui/settings_page.dart' show pickProgramFile;
import 'package:firefox_vpn/ui/signin_dialog.dart';
import 'package:firefox_vpn/ui/widgets.dart';

Map<String, Object?> _account(
  String id,
  String status, {
  bool active = false,
}) => {
  'id': id,
  'name': '$id@example.com',
  'email': '$id@example.com',
  'enabled': true,
  'active': active,
  'status': status,
  'usage': {'limit_bytes': 50 << 30, 'remaining_bytes': 30 << 30},
  'used_percent': 40,
};

/// An in-memory core; it never opens a socket.
class FakeApi implements CoreApi {
  String mode = 'set';

  /// False for a phone: no system proxy; the proxy is turned on or off.
  bool systemProxySupported = true;
  bool on = true;

  /// Mozilla's recommended location, as its server list names it.
  bool recommended = false;

  /// Whether connection tests pass (false: no internet).
  bool online = true;

  /// False: no account added yet.
  bool hasAccounts = true;

  /// The phone reported no network (no Wi-Fi, no mobile data).
  bool noNetwork = false;

  /// The failure code of a failed connection test.
  String testErrorCode = '';

  /// Why the last connect was given up (`connect_failure`).
  String connectFailure = '';

  /// The status's `exit_mismatch`, as the core would send it.
  Map<String, Object?>? exitMismatch;

  /// Another program's system proxy in place of the core's (`by`).
  String? systemProxyTakenBy;

  /// Times the app asked for set while set.
  int retakes = 0;

  /// The TUN mode is offered (Windows), and the status's `tun`.
  bool tunSupported = false;
  Map<String, Object?>? tun;

  Map<String, Object?> get _lastTest => {
    'at': DateTime.now().toUtc().toIso8601String(),
    'ok': online,
    if (!online && testErrorCode.isNotEmpty) 'error_code': testErrorCode,
    'http_status': online ? 204 : 0,
    'tunnel_ms': 120,
    'tls_ms': 90,
    'response_ms': 70,
    'total_ms': 280,
  };

  @override
  Future<ConnectionTest> test() async => ConnectionTest.fromJson(_lastTest);
  bool portTaken = false;
  String location = '';
  Map<String, Object?> config = {
    'routing': {'enabled': false, 'region': ''},
  };
  final accountsJson = [
    _account('alice', 'ready', active: true),
    _account('bob', 'reauth_required'),
  ];

  @override
  CoreEndpoint get endpoint =>
      CoreEndpoint(Uri.parse('http://127.0.0.1:9'), 'test');

  @override
  void close() {}

  @override
  Future<CoreStatus> status() async => CoreStatus.fromJson({
    'state': portTaken
        ? {
            'phase': 'error',
            'message': 'listen tcp 127.0.0.1:10810: bind: address in use',
            'code': 'proxy_port_in_use',
            'address': '127.0.0.1:10810',
          }
        : on
        ? {'phase': 'running', 'message': ''}
        : {'phase': 'off', 'message': 'Proxy off'},
    'system_proxy': systemProxySupported || tunSupported ? mode : 'clear',
    'system_proxy_supported': systemProxySupported,
    'selection': location,
    if (connectFailure.isNotEmpty) 'connect_failure': connectFailure,
    if (exitMismatch != null) 'exit_mismatch': exitMismatch,
    if (systemProxyTakenBy != null)
      'system_proxy_taken': {'by': systemProxyTakenBy},
    if (tunSupported) 'tun_supported': true,
    if (tunSupported && tun != null) 'tun': tun,
    if (update != null) 'update': update,
    if (noNetwork) 'no_network': true,
    'proxy': recommended
        ? {
            'listen': '127.0.0.1:10810',
            'country_code': 'REC',
            'country_name': 'Recomended Location',
            'city_name': 'Recomended Location',
            'selection_source': 'recommended_location',
          }
        : {
            'listen': '127.0.0.1:10810',
            'country_code': 'NL',
            'country_name': 'Netherlands',
            'city_name': 'Amsterdam',
            'transport': 'HTTP/3',
          },
    if (recommended)
      'exit': {'ipv4': '192.0.2.7', 'country_code': 'BE', 'city': 'Brussels'},
    'active_account': accountsJson.first,
    'last_test': _lastTest,
    if (!systemProxySupported)
      'notices': [
        {
          'kind': 'port',
          'detail': '5228',
          'count': 2,
          'hosts': ['mtalk.test'],
        },
      ],
    'accounts': hasAccounts
        ? {'total': 2, 'ready': 1, 'reauth_required': 1}
        : {'total': 0},
    'switch_threshold_percent': 90,
    'version': '9.9',
  });

  @override
  Future<AccountList> accounts() async => AccountList.fromJson({
    'accounts': hasAccounts ? accountsJson : const [],
    'switch_threshold_percent': 90,
  });

  @override
  Future<void> setSystemProxy(String mode) async {
    if (mode == 'set' && this.mode == 'set') {
      retakes++;
      systemProxyTakenBy = null;
    }
    this.mode = mode;
  }

  @override
  Future<void> setPower(bool on) async => this.on = on;

  /// The status's `update` (the Windows app's own update), and what the app
  /// asked of it.
  Map<String, Object?>? update;
  final downloads = <String>[];
  final installs = <(String, List<String>)>[];

  @override
  Future<void> downloadUpdate(String version) async {
    downloads.add(version);
    update = {
      'state': 'downloading',
      'version': version,
      'done': 30,
      'total': 100,
    };
  }

  @override
  Future<void> installUpdate(String version, int pid, List<String> args) async {
    installs.add((version, args));
    update = {'state': 'installing', 'version': version};
  }

  @override
  Future<RoutingInfo> routing() async => RoutingInfo.fromJson({
    'enabled':
        config['routing'] is Map &&
        (config['routing'] as Map)['enabled'] == true,
    'region_rules': ['geosite:ir', 'geoip:ir', 'geoip:private'],
  });

  @override
  Future<LocationList> locations() async => LocationList.fromJson({
    'locations': [
      {
        'code': 'NL',
        'name': 'Netherlands',
        'city': 'Amsterdam',
        'recommended': true,
        'ping_ms': 180,
      },
      {'code': 'DE', 'name': 'Germany', 'city': 'Frankfurt', 'ping_ms': 650},
      // Marked locked in Mozilla's list; listed like any other.
      {'code': 'JP', 'name': 'Japan', 'locked': true, 'ping_error': 'timeout'},
    ],
  });

  @override
  Future<void> setLocation(String country) async => location = country;

  /// Delay measurements asked for.
  int pings = 0;

  @override
  Future<LocationList> pingLocations(List<String> codes) async {
    pings++;
    return locations();
  }

  /// The proxy's connections, in the order they started; clearing keeps
  /// the open ones, as the core does.
  List<Map<String, Object?>> conns = [
    {
      'id': 1,
      'start': '2026-10-26T10:00:01Z',
      'end': '2026-10-26T10:00:01Z',
      'inbound': 'http',
      'target': 'mail.example.com:993',
      'network': 'tcp',
      'route': 'port',
    },
    {
      'id': 2,
      'start': '2026-10-26T10:00:03Z',
      'end': '2026-10-26T10:00:04Z',
      'inbound': 'socks5',
      'target': 'example.ir:443',
      'network': 'tcp',
      'route': 'direct',
    },
    {
      'id': 3,
      'start': '2026-10-26T10:00:05Z',
      'inbound': 'tun',
      'target': 'web.telegram.org:443',
      'network': 'tcp',
      'route': 'vpn',
      'transport': 'h2',
      'up': 2048,
      'down': 1048576,
    },
  ];

  @override
  Future<List<ProxyConnection>> connections() async => [
    for (final c in conns) ProxyConnection.fromJson(c),
  ];

  @override
  Future<List<ProxyConnection>> clearConnections() async {
    conns = [
      for (final c in conns)
        if (c['end'] == null) c,
    ];
    return connections();
  }

  @override
  Future<List<LogEntry>> logs(int after) async => after > 0
      ? const []
      : [
          LogEntry.fromJson({
            'id': 1,
            'level': 'INFO',
            'message': 'proxy started',
          }),
          LogEntry.fromJson({
            'id': 2,
            'level': 'WARN',
            'message': 'renewal slow',
          }),
        ];

  @override
  Future<Map<String, Object?>> settings() async =>
      jsonDecode(jsonEncode(config)) as Map<String, Object?>;

  @override
  Future<void> saveSettings(Map<String, Object?> config) async =>
      this.config = config;

  /// The programs running on the computer (GET /api/tun/programs).
  List<Map<String, Object?>> running = [];

  @override
  Future<List<RunningProgram>> runningPrograms() async => [
    for (final p in running) RunningProgram.fromJson(p),
  ];

  /// The email of the last sign-in started.
  String signInEmail = '';

  /// What a started sign-in answers; otherwise it is working, as the
  /// core's is, and the next read finds the password accepted and an email
  /// code asked for.
  Map<String, Object?>? signInOutcome;

  @override
  Future<SignInState> startSignIn(String email, String password) async {
    signInEmail = email;
    return SignInState.fromJson({
      'id': 's1',
      'email': email,
      'step': SignInStep.working,
      ...?signInOutcome,
    });
  }

  @override
  Future<SignInState> signInState(String id) async => SignInState.fromJson({
    'id': id,
    'email': signInEmail,
    'step': SignInStep.needEmailCode,
    'password_accepted': true,
  });

  @override
  Future<void> cancelSignIn(String id) async {}

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

/// No endless animations (the connected button breathes), as with
/// Windows' animation effects off.
void stillMotion(WidgetTester tester) {
  tester.platformDispatcher.accessibilityFeaturesTestValue =
      const FakeAccessibilityFeatures(disableAnimations: true);
  addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
}

void main() {
  testWidgets('shows the state, turns the VPN off, lists accounts', (
    tester,
  ) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final api = FakeApi();
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    await tester.pumpWidget(VpnApp(core: core, settings: AppSettings()));
    core.start();
    await tester.pumpAndSettle();

    expect(find.text('Connected'), findsOneWidget);
    // Where the traffic goes: the country, under how it was chosen.
    expect(find.text('Netherlands'), findsOneWidget);
    expect(find.text('Recommended location'), findsOneWidget);
    expect(find.textContaining('Amsterdam'), findsNothing);
    // The data used rather than the email.
    expect(find.text('Data used'), findsOneWidget);
    expect(find.textContaining('@example.com'), findsNothing);
    // The two modes, picked by name; System proxy is on.
    expect(find.text('Proxy'), findsOneWidget);
    expect(find.text('System proxy'), findsOneWidget);
    expect(find.textContaining('Windows and most apps'), findsOneWidget);

    // Proxy mode: Windows is left alone, and nothing disconnects.
    await tester.tap(find.text('Proxy'));
    await tester.pumpAndSettle();
    expect(api.mode, 'clear');
    expect(find.text('Connected'), findsOneWidget);
    expect(find.text('Netherlands'), findsOneWidget);
    // The proxy's address shows when the mouse is over Proxy.
    expect(
      find.byTooltip('Proxy service active · 127.0.0.1:10810'),
      findsOneWidget,
    );
    expect(find.textContaining('Only apps set up'), findsOneWidget);

    await tester.tap(find.text('System proxy'));
    await tester.pumpAndSettle();
    expect(api.mode, 'set');
    expect(find.text('Connected'), findsOneWidget);

    // The button turns the proxy off, and on again.
    await tester.tap(find.byTooltip('Click to disconnect'));
    await tester.pumpAndSettle();
    expect(api.on, isFalse);
    expect(find.text('Disconnected'), findsOneWidget);
    await tester.tap(find.byTooltip('Click to connect'));
    await tester.pumpAndSettle();
    expect(api.on, isTrue);
    expect(find.text('Connected'), findsOneWidget);

    await tester.tap(find.text('Accounts').first);
    await tester.pumpAndSettle();
    expect(find.text('alice@example.com'), findsOneWidget);
    expect(find.text('Needs sign-in'), findsOneWidget);
    expect(find.text('Sign in again'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  }, variant: TargetPlatformVariant.only(TargetPlatform.windows));

  testWidgets('explains a missing core', (tester) async {
    stillMotion(tester);
    final core = CoreController(
      () async => throw const CoreUnavailable(
        CoreProblem.noCore,
        'C:/x/firefox-vpn-core.exe',
      ),
      pollInterval: const Duration(hours: 1),
    );
    await tester.pumpWidget(VpnApp(core: core, settings: AppSettings()));
    core.start();
    await tester.pumpAndSettle();

    expect(find.text("Can't reach the core"), findsOneWidget);
    expect(
      find.text(
        'The core program was not found next to the app (C:/x/firefox-vpn-core.exe).',
      ),
      findsOneWidget,
    );

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  testWidgets('speaks Persian right to left', (tester) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final core = CoreController(
      () async => FakeApi(),
      pollInterval: const Duration(hours: 1),
    );
    final settings = AppSettings()..language = 'fa';
    await tester.pumpWidget(VpnApp(core: core, settings: settings));
    core.start();
    await tester.pumpAndSettle();

    expect(find.text('متصل'), findsOneWidget);
    expect(
      Directionality.of(tester.element(find.text('متصل'))),
      TextDirection.rtl,
    );

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  testWidgets('a system language the app lacks gives English, not Arabic', (
    tester,
  ) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    tester.platformDispatcher.localesTestValue = const [
      Locale('de', 'DE'),
      Locale('it'),
    ];
    addTearDown(tester.platformDispatcher.clearLocalesTestValue);

    final core = CoreController(
      () async => FakeApi(),
      pollInterval: const Duration(hours: 1),
    );
    // No language chosen: first run, or "System default".
    await tester.pumpWidget(VpnApp(core: core, settings: AppSettings()));
    core.start();
    await tester.pumpAndSettle();

    final context = tester.element(find.text('Connected'));
    expect(Localizations.localeOf(context), const Locale('en'));
    expect(Directionality.of(context), TextDirection.ltr);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  testWidgets('the sign-in form is one a password manager fills and saves', (
    tester,
  ) async {
    stillMotion(tester);
    final api = FakeApi();
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    core.start();
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () => showSignInDialog(context, core),
            child: const Text('add'),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final calls = <MethodCall>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.textInput,
      (call) async {
        calls.add(call);
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.textInput,
        null,
      ),
    );
    await tester.tap(find.text('add'));
    await tester.pumpAndSettle();

    final fields = tester
        .widgetList<TextField>(find.byType(TextField))
        .toList();
    expect(fields[0].autofillHints, contains(AutofillHints.email));
    expect(fields[1].autofillHints, [AutofillHints.password]);
    expect(find.byType(AutofillGroup), findsOneWidget);

    await tester.enterText(find.byType(TextField).at(0), 'me@example.com');
    await tester.enterText(find.byType(TextField).at(1), 'secret-pass');
    calls.clear();
    List<MethodCall> finish() => calls
        .where((c) => c.method == 'TextInput.finishAutofillContext')
        .toList();
    await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
    await tester.pump();
    await tester.pump();
    // Until Mozilla accepts the password, the form stays (the button busy)
    // and nothing is offered for saving.
    expect(api.signInEmail, 'me@example.com');
    expect(find.byType(AutofillGroup), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    expect(finish(), isEmpty);

    // The next read finds it accepted: the save is asked for, then the
    // form's cancel when it closes follows (the engine ignores it then: no
    // field is connected any more).
    await tester.pump(const Duration(seconds: 1));
    await tester.pump();
    await tester.pump();
    expect(finish(), isNotEmpty);
    expect(finish().first.arguments, true);

    // The code step's field is offered one-time codes.
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(find.byType(TextField)).autofillHints, [
      AutofillHints.oneTimeCode,
    ]);
    // The emailed code takes digits only, from the number keyboard; a
    // Persian keyboard's digits become 0-9.
    final code = tester.widget<TextField>(find.byType(TextField));
    expect(code.keyboardType, TextInputType.number);
    await tester.enterText(find.byType(TextField), '۱۲a3 4-۵٦');
    expect(code.controller!.text, '123456');

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  testWidgets('an email without an account says so and how to make one', (
    tester,
  ) async {
    stillMotion(tester);
    final api = FakeApi()
      ..signInOutcome = {
        'step': SignInStep.failed,
        'message': 'The account was not added.',
        'error': 'No Firefox Account exists for this email.',
        'error_code': SignInError.noAccount,
      };
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    core.start();
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('fa'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () => showSignInDialog(context, core),
            child: const Text('add'),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('add'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).at(0), 'nobody@example.com');
    await tester.enterText(find.byType(TextField).at(1), 'pw');
    await tester.tap(find.byType(FilledButton));
    await tester.pumpAndSettle();

    final l = lookupAppLocalizations(const Locale('fa'));
    // The form is back with the email as typed, to correct it.
    expect(find.text(l.signInFailed), findsNothing);
    expect(find.text('nobody@example.com'), findsOneWidget);
    expect(find.text(l.signInNoAccount), findsOneWidget);
    expect(find.text(l.signInNoAccountHint), findsOneWidget);
    expect(find.text(l.createAccountButton), findsOneWidget);
    expect(find.textContaining('No Firefox Account'), findsNothing);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  testWidgets('an account without a password offers to set one', (
    tester,
  ) async {
    stillMotion(tester);
    final api = FakeApi()
      ..signInOutcome = {
        'step': SignInStep.failed,
        'message': 'The account was not added.',
        'error': 'This account has no password.',
        'error_code': SignInError.noPassword,
      };
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    core.start();
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('fa'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () => showSignInDialog(context, core),
            child: const Text('add'),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('add'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).at(0), 'google@example.com');
    await tester.enterText(find.byType(TextField).at(1), 'pw');
    await tester.tap(find.byType(FilledButton));
    await tester.pumpAndSettle();

    final l = lookupAppLocalizations(const Locale('fa'));
    // Its own text, and the button to set a password instead of Try again.
    expect(find.text(l.signInNoPassword), findsOneWidget);
    expect(find.text(l.setPasswordButton), findsOneWidget);
    expect(find.text(l.tryAgain), findsNothing);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  testWidgets('a wrong password keeps the form and what was typed', (
    tester,
  ) async {
    stillMotion(tester);
    final api = FakeApi()
      ..signInOutcome = {
        'step': SignInStep.failed,
        'error': 'Incorrect password.',
        'error_code': SignInError.wrongPassword,
      };
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    core.start();
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () => showSignInDialog(context, core),
            child: const Text('add'),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final calls = <MethodCall>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.textInput,
      (call) async {
        calls.add(call);
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.textInput,
        null,
      ),
    );
    bool saveAsked() => calls.any(
      (c) =>
          c.method == 'TextInput.finishAutofillContext' && c.arguments == true,
    );
    await tester.tap(find.text('add'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).at(0), 'me@example.com');
    await tester.enterText(find.byType(TextField).at(1), 'almost-righ');
    await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
    await tester.pumpAndSettle();

    final l = lookupAppLocalizations(const Locale('en'));
    expect(find.text(l.signInWrongPassword), findsOneWidget);
    // A refused password is not offered for saving.
    expect(saveAsked(), isFalse);
    final fields = tester
        .widgetList<TextField>(find.byType(TextField))
        .toList();
    expect(fields, hasLength(2));
    expect(fields[0].controller!.text, 'me@example.com');
    expect(fields[1].controller!.text, 'almost-righ');
    expect(fields[1].focusNode!.hasFocus, isTrue);
    expect(find.widgetWithText(FilledButton, 'Sign in'), findsOneWidget);

    // Sending the corrected password starts a new sign-in.
    api.signInOutcome = null;
    await tester.enterText(find.byType(TextField).at(1), 'almost-right');
    await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    await tester.pump();
    await tester.pumpAndSettle();
    // Accepted: now it is offered.
    expect(saveAsked(), isTrue);
    expect(find.text(l.signInWrongPassword), findsNothing);
    expect(find.text(l.stepEmailCode('me@example.com')), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  testWidgets('the close dialog returns the choice and remember flag', (
    tester,
  ) async {
    stillMotion(tester);
    CloseChoice? choice;
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () async => choice = await showCloseDialog(context),
            child: const Text('close'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('close'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Remember my choice'));
    await tester.tap(find.text('Minimize to tray'));
    await tester.pumpAndSettle();
    expect(choice, (action: CloseAction.tray, remember: true));
  });

  testWidgets('the welcome page sets the language and the routing', (
    tester,
  ) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final api = FakeApi();
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    final settings = AppSettings()
      ..firstRun = true
      ..language = 'en';
    await tester.pumpWidget(VpnApp(core: core, settings: settings));
    core.start();
    await tester.pumpAndSettle();
    expect(find.text('Welcome'), findsOneWidget);

    // Persian brings Iran's routing with it.
    await tester.tap(find.text('English'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('فارسی').last);
    await tester.pumpAndSettle();
    expect(find.text('خوش آمدید'), findsOneWidget);
    expect(find.text('ایران'), findsOneWidget);

    await tester.tap(find.text('شروع'));
    await tester.pumpAndSettle();
    expect(settings.firstRun, isFalse);
    expect(settings.language, 'fa');
    // Build 2057 (audit F-H10): smart routing starts OFF unless the
    // user actively picks a region on the welcome page
    // (welcome_page.dart: the language-suggested region alone must
    // not turn it on) — the old expectation asserted the bug.
    expect(api.config['routing'], {'enabled': false, 'region': 'ir'});
    expect(find.text('متصل'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  testWidgets('offers another port when the proxy port is taken', (
    tester,
  ) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final api = FakeApi()..portTaken = true;
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    await tester.pumpWidget(VpnApp(core: core, settings: AppSettings()));
    core.start();
    await tester.pumpAndSettle();

    expect(
      find.text(
        'Port 10810 is used by another program, so the proxy cannot start.',
      ),
      findsOneWidget,
    );
    expect(find.text('Change port'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  for (final (language, connected) in [
    ('zh', '已连接'),
    ('ru', 'Подключено'),
    ('es', 'Conectado'),
    ('tr', 'Bağlı'),
    ('pt', 'Conectado'),
    ('zh_Hant', '已連線'),
    ('vi', 'Đã kết nối'),
    ('ar', 'متصل'),
    ('bn', 'সংযুক্ত'),
    ('fr', 'Connecté'),
    ('hu', 'Csatlakozva'),
    ('id', 'Terhubung'),
    ('az', 'Qoşulub'),
  ]) {
    testWidgets('speaks $language', (tester) async {
      stillMotion(tester);
      tester.view.physicalSize = const Size(1200, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);

      final core = CoreController(
        () async => FakeApi(),
        pollInterval: const Duration(hours: 1),
      );
      await tester.pumpWidget(
        VpnApp(core: core, settings: AppSettings()..language = language),
      );
      core.start();
      await tester.pumpAndSettle();
      expect(find.text(connected), findsOneWidget);
      expect(
        Directionality.of(tester.element(find.text(connected))),
        AppSettings.rtlLanguages.contains(language)
            ? TextDirection.rtl
            : TextDirection.ltr,
      );

      await tester.pumpWidget(const SizedBox());
      core.dispose();
    });
  }

  testWidgets('shows the real delay, and the logs for everyone', (
    tester,
  ) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final api = FakeApi();
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    final settings = AppSettings();
    await tester.pumpWidget(VpnApp(core: core, settings: settings));
    core.start();
    await tester.pumpAndSettle();

    // The response time, as v2ray clients show it; no test stages.
    expect(find.text('70 ms'), findsWidgets);
    expect(find.text('Total 280 ms'), findsNothing);
    expect(find.textContaining('Tunnel'), findsNothing);
    expect(find.text('HTTP 204'), findsNothing);
    // The logs are there for everyone.
    expect(find.text('Logs'), findsOneWidget);

    await tester.tap(find.text('Logs'));
    await tester.pumpAndSettle();
    expect(find.textContaining('proxy started'), findsOneWidget);
    expect(find.textContaining('renewal slow'), findsOneWidget);

    // The proxy's connections, in the second tab, in the order they started;
    // how each came and its traffic only when asked for.
    await tester.tap(find.text('Connections'));
    await tester.pump(const Duration(milliseconds: 100));
    await tester.pumpAndSettle();
    expect(find.text('1 open'), findsOneWidget);
    expect(find.text('web.telegram.org:443'), findsOneWidget);
    expect(find.text('Proxy'), findsOneWidget);
    expect(find.text('Direct'), findsOneWidget);
    expect(find.text('Port refused'), findsOneWidget);
    expect(find.textContaining('1.0 MB'), findsNothing);
    expect(find.text('TUN'), findsNothing);
    expect(find.text('TCP'), findsNWidgets(3));
    // The destination gets the most room.
    expect(
      tester.getSize(find.text('web.telegram.org:443')).width,
      greaterThan(100),
    );
    expect(
      tester.getTopLeft(find.text('example.ir:443')).dy,
      lessThan(tester.getTopLeft(find.text('web.telegram.org:443')).dy),
    );
    // Columns are chosen, and the choice is kept.
    await tester.tap(find.byTooltip('Columns'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(CheckboxMenuButton, 'Traffic'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(CheckboxMenuButton, 'Inbound'));
    await tester.pumpAndSettle();
    await tester.tapAt(Offset.zero);
    await tester.pumpAndSettle();
    expect(find.text('TUN'), findsOneWidget);
    expect(find.textContaining('H2'), findsNothing);
    expect(find.textContaining('1.0 MB'), findsOneWidget);
    expect(settings.hiddenConnectionColumns, {'duration'});

    // Clear empties the list, the open ones too, also when the tab opens
    // again; later connections show.
    await tester.tap(find.byTooltip('Clear'));
    await tester.pumpAndSettle();
    expect(find.text('No connections yet.'), findsOneWidget);
    await tester.tap(find.text('Log'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Connections'));
    await tester.pump(const Duration(milliseconds: 100));
    await tester.pumpAndSettle();
    expect(find.text('web.telegram.org:443'), findsNothing);
    api.conns.add({
      'id': 4,
      'start': '2026-10-26T10:00:09Z',
      'target': 'new.example.com:443',
      'route': 'vpn',
    });
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    expect(find.text('new.example.com:443'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  testWidgets('lists servers by delay and uses one', (tester) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final api = FakeApi();
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    await tester.pumpWidget(VpnApp(core: core, settings: AppSettings()));
    core.start();
    await tester.pumpAndSettle();

    await tester.tap(find.text('Servers'));
    await tester.pumpAndSettle();
    // Never measured: the page measures the delays as it opens.
    expect(api.pings, 1);
    // The app's choices first, then the locations with their delay.
    expect(find.text('Recommended'), findsOneWidget);
    expect(find.text('Fastest'), findsOneWidget);
    expect(find.text('Netherlands'), findsOneWidget);
    expect(find.text('Germany'), findsOneWidget);
    expect(find.text('180 ms'), findsOneWidget);
    // Every location is in the one list, also one Mozilla marks locked
    // that did not answer; there is nothing to show or hide.
    expect(find.text('Japan'), findsOneWidget);
    expect(find.textContaining('locked'), findsNothing);
    expect(find.byIcon(Icons.lock_outline_rounded), findsNothing);

    // A tap on a row chooses it.
    await tester.tap(find.text('Germany'));
    await tester.pumpAndSettle();
    expect(api.location, 'DE');
    await tester.tap(find.text('Recommended'));
    await tester.pumpAndSettle();
    expect(api.location, '');
    await tester.tap(find.text('Japan'));
    await tester.pumpAndSettle();
    expect(api.location, 'JP');

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  testWidgets('a refused location offers the recommended one', (tester) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    // The chosen location's server refuses the account: the test fails.
    final api = FakeApi()
      ..location = 'JP'
      ..online = false
      ..testErrorCode = Failure.locationRefused;
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    await tester.pumpWidget(VpnApp(core: core, settings: AppSettings()));
    core.start();
    await tester.pumpAndSettle();

    expect(
      find.text(
        "This country isn't open to your account. Choose another country.",
      ),
      findsOneWidget,
    );
    await tester.tap(find.text('Use the recommended location'));
    await tester.pumpAndSettle();
    expect(api.location, '');

    // A connect given up for the same reason offers it too.
    api
      ..on = false
      ..online = true
      ..location = 'JP'
      ..connectFailure = Failure.locationRefused;
    await core.refresh();
    await tester.pumpAndSettle();
    expect(
      find.text(
        "This country isn't open to your account. Choose another country.",
      ),
      findsOneWidget,
    );
    expect(find.text('Use the recommended location'), findsOneWidget);

    // Other failures do not.
    api.connectFailure = Failure.unreachable;
    await core.refresh();
    await tester.pumpAndSettle();
    expect(find.text('Use the recommended location'), findsNothing);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  }, variant: TargetPlatformVariant.only(TargetPlatform.windows));

  testWidgets('warns when the public IP is in another country', (tester) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final api = FakeApi()
      ..location = 'GB'
      ..exitMismatch = {
        'chosen_country_code': 'GB',
        'chosen_country_name': 'United Kingdom',
        'exit_country_code': 'DE',
      };
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    await tester.pumpWidget(VpnApp(core: core, settings: AppSettings()));
    core.start();
    await tester.pumpAndSettle();

    // A soft warning: still connected.
    expect(find.text('Connected'), findsOneWidget);
    expect(
      find.text('You chose United Kingdom, but your IP is in Germany.'),
      findsOneWidget,
    );

    // Never for the recommended location or the fastest one.
    for (final selection in ['', 'fastest']) {
      api.location = selection;
      await core.refresh();
      await tester.pumpAndSettle();
      expect(find.textContaining('but your IP is in'), findsNothing);
    }

    // Nor without a mismatch.
    api
      ..location = 'GB'
      ..exitMismatch = null;
    await core.refresh();
    await tester.pumpAndSettle();
    expect(find.textContaining('but your IP is in'), findsNothing);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  }, variant: TargetPlatformVariant.only(TargetPlatform.windows));

  testWidgets('opens settings sections and the About tab', (tester) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final api = FakeApi()
      ..config = {
        'proxy': {'listen': '127.0.0.1:10810'},
        'routing': {
          'enabled': true,
          'region': 'ir',
          'direct': ['geoip:ir', 'domain:my.example'],
        },
      };
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    await tester.pumpWidget(VpnApp(core: core, settings: AppSettings()));
    core.start();
    await tester.pumpAndSettle();

    await tester.tap(find.text('Settings'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Routing'));
    await tester.pumpAndSettle();
    expect(find.text('Direct connection for local sites'), findsOneWidget);
    // The country's rules are in the editable Direct list.
    final direct = find.widgetWithText(TextField, 'Direct');
    expect(
      tester.widget<TextField>(direct).controller!.text,
      'geoip:ir\ndomain:my.example',
    );
    // Restoring puts the region's rules back first, keeping the user's.
    await tester.tap(find.text("Restore the region's rules"));
    await tester.pumpAndSettle();
    final routing = api.config['routing'] as Map<String, Object?>;
    expect(routing['direct'], [
      'geosite:ir',
      'geoip:ir',
      'geoip:private',
      'domain:my.example',
    ]);
    await tester.tap(find.byTooltip('Back'));
    await tester.pumpAndSettle();
    expect(find.text('DNS'), findsOneWidget);

    // Choices open in a dialog in the middle of the window.
    await tester.tap(find.text('General'));
    await tester.pumpAndSettle();
    // Build 2057 (audit F-H10): the old "System default" text was
    // the Language row's system value; the app now defaults to
    // English (AppSettings.language = 'en') and to the dark theme
    // (themeMode = ThemeMode.dark) — so the rows read "English"
    // and "Dark", and the Theme row's "Dark" is the choice that
    // still opens the dialog.
    await tester.tap(find.text('Dark'));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsNothing);
    await tester.tap(find.byTooltip('Back'));
    await tester.pumpAndSettle();

    // Esc goes back one level too.
    await tester.tap(find.text('Connection'));
    await tester.pumpAndSettle();
    expect(find.text('Listen on'), findsOneWidget);
    expect(find.text('127.0.0.1 · this device only'), findsOneWidget);
    // The app's port is under Advanced, not here; sleep is a connection
    // setting. Every location is usable: no switch for locked ones.
    expect(find.text('App port'), findsNothing);
    expect(find.text('Allow locked locations'), findsNothing);
    expect(find.text('Sleep when idle after'), findsOneWidget);

    // Changing the proxy port starts from the current one, not from "taken".
    await tester.tap(find.text('Proxy port'));
    await tester.pumpAndSettle();
    expect(find.textContaining('is taken'), findsNothing);
    expect(
      tester.widget<TextField>(find.byType(TextField).last).controller!.text,
      '10810',
    );
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();

    // The proxy login: one form, both fields saved together.
    await tester.tap(find.text('Proxy login'));
    await tester.pumpAndSettle();
    expect(find.text('Save'), findsOneWidget);
    await tester.enterText(
      find.widgetWithText(TextField, 'Proxy username'),
      'user',
    );
    await tester.ensureVisible(find.widgetWithText(FilledButton, 'Save'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Save'));
    await tester.pumpAndSettle();
    expect(find.text('Fill in both, or leave both empty.'), findsOneWidget);
    await tester.enterText(
      find.widgetWithText(TextField, 'Proxy password'),
      'secret',
    );
    await tester.ensureVisible(find.widgetWithText(FilledButton, 'Save'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Save'));
    await tester.pumpAndSettle();
    final proxy = api.config['proxy'] as Map<String, Object?>;
    expect((proxy['username'], proxy['password']), ('user', 'secret'));

    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(find.text('Listen on'), findsNothing);
    await tester.tap(find.text('Advanced'));
    await tester.pumpAndSettle();
    // Only the computer's app port and web dashboard.
    expect(find.text('App port'), findsOneWidget);
    expect(find.text('Web dashboard'), findsOneWidget);
    expect(find.byType(Switch), findsNothing);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(find.text('DNS'), findsOneWidget);

    // The accounts page says where to make an account.
    await tester.tap(find.text('Accounts'));
    await tester.pumpAndSettle();
    expect(find.text("Don't have a Firefox Account?"), findsOneWidget);
    expect(find.text('accounts.firefox.com'), findsOneWidget);

    await tester.tap(find.text('About'));
    await tester.pumpAndSettle();
    expect(find.text('9.9'), findsOneWidget);
    expect(find.text('Check for updates'), findsWidgets);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  // Rewritten for the Ember phone shell in build 2087 (analysis
  // A3; quarantined 2026-11-14 in build 2057, audit F-H10, when
  // the phone shell became EmberShell): the steps now follow
  // the Ember UI — the map home with its engine chips, the
  // Account tab, Ember Settings (whose Mozilla section gained
  // its missing Core logs row in this build), and "All settings"
  // into the legacy settings tree, whose pages keep their own
  // back bar. The surface is 500 dp wide: under the test font's
  // ~1 em glyph metrics the header's brand panel measures
  // ~285 dp (vs ~190 dp in a real font, which fits a 386 dp
  // phone), so at handset widths the header Row reports a
  // phantom overflow. Layout fit itself is covered by 'the
  // smallest windows keep everything inside'; these four tests
  // pin behaviour, not fit.
  testWidgets('a phone gets Home and Settings, and pages with a back bar', (
    tester,
  ) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(624, 915);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final core = CoreController(
      () async => FakeApi(),
      pollInterval: const Duration(hours: 1),
    );
    await tester.pumpWidget(VpnApp(core: core, settings: AppSettings()));
    core.start();
    await tester.pumpAndSettle();

    // The map home: the Settings chip and the Mozilla
    // Locations/Account pills — and no top-level Logs tab.
    // PIN UPDATED (fidelity repair, post-batch-3): the R1/R2
    // home recomposition retired the legacy header's text
    // pills and rail chips; on Home the Settings and
    // Locations routes are now the slim control bar's round
    // icon buttons, pinned here by the tooltip words they
    // have always carried. The routes and their one-tap
    // reach are unchanged; Account keeps its text route
    // (restored in the home header, same repair).
    expect(find.byTooltip('Settings'), findsOneWidget);
    expect(find.byTooltip('Locations'), findsOneWidget);
    expect(find.text('Account'), findsOneWidget);
    expect(find.text('Logs'), findsNothing);

    // The Account tab carries the accounts (loaded with the
    // first refresh, as on a real start; the cards sit below
    // the bootstrap card, so the list is dragged up to them,
    // and the page masks the addresses — a•••@example.com is
    // alice's card).
    await core.refresh();
    await tester.tap(find.text('Account'));
    await tester.pumpAndSettle();
    for (
      var i = 0;
      i < 6 && find.text('a•••@example.com').evaluate().isEmpty;
      i++
    ) {
      await tester.drag(find.byType(ListView).first, const Offset(0, -350));
      await tester.pumpAndSettle();
    }
    expect(find.text('a•••@example.com'), findsOneWidget);
    // Home again. PIN UPDATED (build 2148, FIX 3): engine
    // pages carry no engine selector any more — the header's
    // BACK control is the way home (the old text read "via
    // the Mozilla chip").
    await tester.tap(find.text('BACK'));
    await tester.pumpAndSettle();
    // PIN UPDATED (fidelity repair): Locations on Home is
    // the slim bar's shield button — see the note above.
    expect(find.byTooltip('Locations'), findsOneWidget);

    // The Mozilla core's log page, under the Ember back bar:
    // cleared logs stay cleared when the page opens again.
    // PIN UPDATED (fidelity repair): Settings from Home is
    // the slim bar's gear button, tapped by its tooltip.
    await tester.tap(find.byTooltip('Settings'));
    await tester.pumpAndSettle();
    // Build 2095 harness repair: the Mozilla settings
    // section grew (transport row, Guardian pass row) and
    // the Core logs row now starts below the fold, under
    // the shell's floating bar — scroll until it is
    // VISIBLE (built-but-covered is not tappable) before
    // tapping.
    await tester.scrollUntilVisible(
      find.text('Core logs'),
      300,
      scrollable: find
          .descendant(
            of: find.byType(ListView).first,
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Core logs'));
    await tester.pumpAndSettle();
    expect(find.byType(AppBar), findsOneWidget);
    expect(find.textContaining('proxy started'), findsOneWidget);
    await tester.tap(find.byTooltip('Clear'));
    await tester.pumpAndSettle();
    // Build 2092 (UI audit item 51): Clear confirms first —
    // the destructive tap now opens the shared confirmation,
    // and only the confirm button clears.
    await tester.tap(find.widgetWithText(TextButton, 'Clear'));
    await tester.pumpAndSettle();
    expect(find.textContaining('proxy started'), findsNothing);
    await tester.tap(find.byTooltip('Back'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Core logs'));
    await tester.pumpAndSettle();
    expect(find.textContaining('proxy started'), findsNothing);
    await tester.tap(find.byTooltip('Back'));
    await tester.pumpAndSettle();

    // "All settings" opens the legacy tree under its own back
    // bar; a section page backs out to the sections list, and
    // the page backs out to Ember Settings.
    // Build 2147 (fix item #23 harness note): the slim
    // header's chip row added a second on-screen Scrollable,
    // so the implicit single-Scrollable lookup in
    // scrollUntilVisible now fails — pass the settings list's
    // own Scrollable explicitly, as the Core logs step above
    // already does.
    await tester.scrollUntilVisible(
      find.text('All settings'),
      200,
      scrollable: find
          .descendant(
            of: find.byType(ListView).first,
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('All settings'));
    await tester.pumpAndSettle();
    expect(find.byType(AppBar), findsOneWidget);
    await tester.tap(find.text('Account switching'));
    await tester.pumpAndSettle();
    expect(find.text('Switch account at'), findsOneWidget);
    // Two Back tooltips coexist here: the settings page's own
    // (first in the tree) and the pushed route's bar — the
    // page's goes back to the sections list.
    await tester.tap(find.byTooltip('Back').first);
    await tester.pumpAndSettle();
    expect(find.text('General'), findsOneWidget);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('Language'), findsOneWidget);

    // Home from Settings. PIN UPDATED (build 2148, FIX 3):
    // the Settings tab's header BACK control is the way home
    // (the old text tapped the Settings close chip).
    await tester.tap(find.text('BACK'));
    await tester.pumpAndSettle();
    // PIN UPDATED (fidelity repair): Locations on Home is
    // the slim bar's shield button — see the note above.
    expect(find.byTooltip('Locations'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  // Rewritten for the Ember phone shell in build 2087 (analysis
  // A3; quarantined 2026-11-14 in build 2057, audit F-H10): the
  // path is the Settings chip, then "All settings" (همه تنظیمات)
  // into the legacy settings tree, whose General page carries
  // the rows whose geometry this test pins.
  testWidgets('a phone in Persian lays the settings out right to left', (
    tester,
  ) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(624, 915);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final core = CoreController(
      () async => FakeApi(),
      pollInterval: const Duration(hours: 1),
    );
    await tester.pumpWidget(
      VpnApp(core: core, settings: AppSettings()..language = 'fa'),
    );
    core.start();
    await tester.pumpAndSettle();

    // PIN UPDATED (fidelity repair, post-batch-3): Settings
    // from Home is the slim bar's gear button, tapped by its
    // tooltip — see the note in 'a phone gets Home and
    // Settings' above.
    // FINDER UPDATED by build 2167 (WS4): the gear's tooltip
    // is localized now (ARB key navSettings) — in this
    // Persian journey it renders 'تنظیمات', so the tap finds
    // it by its Persian tooltip.
    await tester.tap(find.byTooltip('تنظیمات'));
    await tester.pumpAndSettle();
    // Build 2147 (fix item #23 harness note): explicit
    // Scrollable, as in the English journey above — the slim
    // header's chip row is a second on-screen Scrollable now.
    await tester.scrollUntilVisible(
      find.text('همه تنظیمات'),
      200,
      scrollable: find
          .descendant(
            of: find.byType(ListView).first,
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('همه تنظیمات'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('عمومی'));
    await tester.pumpAndSettle();
    // One row per setting: the name on the right (the start), the switch
    // at the end, on the left.
    final label = tester.getRect(find.text('نمایش IP عمومی'));
    final control = tester.getRect(find.byType(Switch).first);
    expect(label.right, greaterThan(300));
    expect(control.right, lessThan(label.left));
    expect((control.center.dy - label.center.dy).abs(), lessThan(24));
    // Back to the sections list: the page's own back button,
    // found by its icon — its tooltip is localized, and the
    // route's AppBar back button shares the icon, so the
    // page's (first in the tree) is the target.
    await tester.tap(find.byType(BackButtonIcon).first);
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('تعویض خودکار حساب'), 200);
    await tester.tap(find.text('تعویض خودکار حساب'));
    await tester.pumpAndSettle();
    // A text setting's editor is a row in RTL: the field keeps
    // its width at the start (the right), its Save at the end
    // side (the left), on the same row.
    final field = tester.getRect(find.byType(TextField).first);
    final save = tester.getRect(find.byType(FilledButton).first);
    expect(field.width, greaterThan(300));
    expect(save.right, lessThan(field.left));
    expect((save.center.dy - field.center.dy).abs(), lessThan(60));

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  // Rewritten for the Ember phone shell in build 2087 (analysis
  // A3; quarantined 2026-11-14 in build 2057, audit F-H10): the
  // Mozilla state now reads from the Ember bottom bar (state
  // word + LOCATION / EXIT IP cells), the account's data used
  // from the Account tab, and the bar's power capsule is the
  // on/off toggle.
  testWidgets('a phone turns the whole proxy on and off', (tester) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(624, 915);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final api = FakeApi()
      ..systemProxySupported = false
      ..recommended = true;
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
      turnOn: (on) async => api.on = on,
    );
    // Build 2095 (whole-app journey audit #28): the exit
    // IP is gated on the Show public IP setting now — the
    // test opts in, as a user who wants it shown does.
    await tester.pumpWidget(
      VpnApp(core: core, settings: AppSettings()..showPublicIp = true),
    );
    core.start();
    await tester.pumpAndSettle();
    await core.runTest();
    await tester.pumpAndSettle();

    // On, with no system proxy: connected, not "proxy only".
    expect(find.text('Connected'), findsOneWidget);
    // Connected through the recommended location; the exit IP
    // is the bar's EXIT IP cell.
    expect(find.textContaining('Recomended Location'), findsWidgets);
    expect(find.textContaining('192.0.2.7'), findsWidgets);
    // The account email is not on the phone's home.
    expect(find.textContaining('@example.com'), findsNothing);
    // Apps in the VPN trying refused ports are no news on the phone.
    expect(find.textContaining('5228'), findsNothing);
    // The local proxy address is not shown on the home.
    expect(find.textContaining('10810'), findsNothing);

    // The account's data lives on the Account tab: alice's
    // card shows what is left of the 50 GB limit.
    await tester.tap(find.text('Account'));
    await tester.pumpAndSettle();
    for (
      var i = 0;
      i < 6 && find.textContaining('GB remaining').evaluate().isEmpty;
      i++
    ) {
      await tester.drag(find.byType(ListView).first, const Offset(0, -350));
      await tester.pumpAndSettle();
    }
    expect(find.textContaining('30.0 GB remaining'), findsWidgets);
    // Home again. PIN UPDATED (build 2148, FIX 3): the
    // header's BACK control returns to the map tab (the old
    // text tapped the current engine's chip).
    await tester.tap(find.text('BACK'));
    await tester.pumpAndSettle();
    expect(find.text('Connected'), findsOneWidget);

    await tester.tap(find.byIcon(Icons.power_settings_new_rounded));
    await tester.pumpAndSettle();
    expect(api.on, isFalse);
    expect(find.text('Not connected'), findsOneWidget);

    await tester.tap(find.byIcon(Icons.power_settings_new_rounded));
    await tester.pumpAndSettle();
    expect(api.on, isTrue);
    expect(find.text('Connected'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  test('the quota turns amber 10 points before the switch and red at it', () {
    expect(quotaColor(50, 95), StatusColors.good);
    expect(quotaColor(84.9, 95), StatusColors.good);
    expect(quotaColor(85, 95), StatusColors.busy);
    expect(quotaColor(95, 95), StatusColors.bad);
    expect(quotaColor(100, 95), StatusColors.bad);
    // The user's own threshold moves both.
    expect(quotaColor(72, 80), StatusColors.busy);
    expect(quotaColor(80, 80), StatusColors.bad);
    // Unknown threshold: the core's default, 95%.
    expect(quotaColor(90, 0), StatusColors.busy);
  });

  // Rewritten for the Ember phone shell in build 2087 (analysis
  // A3; quarantined 2026-11-14 in build 2057, audit F-H10). The
  // phone bar's Mozilla word is the core's phase (the settled
  // 2057 semantics — the failure detail is a desktop-overview
  // surface); what the bar claims only after a test passes is
  // the latency microLine, and since build 2087 a device with
  // no network at all says so in the state word itself.
  testWidgets('a phone says connecting until a test passes', (tester) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(624, 915);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final api = FakeApi()
      ..systemProxySupported = false
      ..online = false;
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
      turnOn: (on) async => api.on = on,
    );
    await tester.pumpWidget(VpnApp(core: core, settings: AppSettings()));
    core.start();
    await tester.pumpAndSettle();

    // No internet: the proxy runs, but no test has passed, so
    // the bar makes no latency claim for the session — and
    // since build 2116 (B1-1) the word itself waits for a
    // passing test too: 'Connected' is a confirmed claim,
    // not the phase's.
    expect(find.text('Connecting…'), findsOneWidget);
    expect(find.text('Connected'), findsNothing);
    expect(find.textContaining('LATENCY'), findsNothing);

    // The internet is back: the next test passes, and the bar
    // shows the measured latency.
    api.online = true;
    await core.runTest();
    await core.refresh();
    await tester.pumpAndSettle();
    expect(find.textContaining('LATENCY 70ms'), findsOneWidget);

    // Wi-Fi and mobile data off: the app says so at once, in
    // the state word, without a test.
    api.noNetwork = true;
    await core.refresh();
    await tester.pumpAndSettle();
    expect(find.textContaining('No internet connection'), findsOneWidget);
    expect(find.text('Connected'), findsNothing);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  });

  testWidgets('a nearly used account suggests another one, for a minute', (
    tester,
  ) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    // 3 GB left, and the other account needs signing in: nobody takes over.
    final api = FakeApi();
    api.accountsJson.first['usage'] = {
      'limit_bytes': 50 << 30,
      'remaining_bytes': 3 << 30,
    };
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    final settings = AppSettings();
    await tester.pumpWidget(VpnApp(core: core, settings: settings));
    core.start();
    await tester.pumpAndSettle();
    await core.runTest();
    await tester.pumpAndSettle();

    final notice = find.textContaining('running out of data');
    expect(notice, findsOneWidget);
    expect(find.textContaining('3 GB'), findsOneWidget);
    expect(find.textContaining('50 GB'), findsOneWidget);

    // Gone after a minute.
    await tester.pump(const Duration(seconds: 61));
    await tester.pumpAndSettle();
    expect(notice, findsNothing);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  }, variant: TargetPlatformVariant.only(TargetPlatform.windows));

  testWidgets('connecting without an account opens the accounts page', (
    tester,
  ) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final api = FakeApi()..hasAccounts = false;
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    await tester.pumpWidget(VpnApp(core: core, settings: AppSettings()));
    core.start();
    await tester.pumpAndSettle();

    // Waiting for an account counts as on: the button would disconnect.
    await tester.tap(find.byTooltip('Click to disconnect'));
    await tester.pumpAndSettle();
    // The page that explains accounts, not the sign-in form.
    expect(find.byType(Dialog), findsNothing);
    expect(find.text('No accounts yet'), findsOneWidget);
    expect(find.text('Add account'), findsWidgets);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  }, variant: TargetPlatformVariant.only(TargetPlatform.windows));

  testWidgets('the computer says connecting until a test passes', (
    tester,
  ) async {
    stillMotion(tester);
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final api = FakeApi()
      ..online = false
      ..recommended = true;
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    final settings = AppSettings();
    await tester.pumpWidget(VpnApp(core: core, settings: settings));
    core.start();
    await tester.pumpAndSettle();

    // The system proxy is set, but no test has passed.
    expect(find.text('Connecting…'), findsOneWidget);
    expect(find.textContaining("Couldn't connect"), findsOneWidget);
    // The proxy service still runs for apps set up by hand.
    // The proxy's address shows when the mouse is over Proxy.
    expect(
      find.byTooltip('Proxy service active · 127.0.0.1:10810'),
      findsOneWidget,
    );

    api.online = true;
    await core.runTest();
    await tester.pumpAndSettle();
    expect(find.text('Connected'), findsOneWidget);

    // The public IP shows only when asked for (Settings, Advanced); the
    // exit's country shows either way.
    expect(find.text('Belgium'), findsWidgets);
    expect(find.textContaining('192.0.2.7'), findsNothing);
    settings.update(showPublicIp: true);
    await tester.pumpAndSettle();
    expect(find.textContaining('192.0.2.7'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  }, variant: TargetPlatformVariant.only(TargetPlatform.windows));

  testWidgets(
    'another program taking the system proxy is shown, and taken back',
    (tester) async {
      stillMotion(tester);
      tester.view.physicalSize = const Size(1200, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);

      final api = FakeApi()..systemProxyTakenBy = '127.0.0.1:7890';
      final core = CoreController(
        () async => api,
        pollInterval: const Duration(hours: 1),
      );
      await tester.pumpWidget(VpnApp(core: core, settings: AppSettings()));
      core.start();
      await tester.pumpAndSettle();
      expect(
        find.textContaining('Another program set the system proxy to'),
        findsOneWidget,
      );
      await tester.tap(find.text('Set it again'));
      await tester.pumpAndSettle();
      expect(api.retakes, 1);
      expect(find.text('Set it again'), findsNothing);

      // Turned off by the other program; not shown in Proxy mode.
      api.systemProxyTakenBy = '';
      await core.refresh();
      await tester.pumpAndSettle();
      expect(
        find.text(
          "Another program turned the system proxy off, so traffic doesn't go through the VPN.",
        ),
        findsOneWidget,
      );
      api.mode = 'clear';
      await core.refresh();
      await tester.pumpAndSettle();
      expect(find.text('Set it again'), findsNothing);

      await tester.pumpWidget(const SizedBox());
      core.dispose();
    },
    variant: TargetPlatformVariant.only(TargetPlatform.windows),
  );

  testWidgets('the smallest windows keep everything inside', (tester) async {
    stillMotion(tester);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    // The computer layout at the window's smallest inside: the side menu's
    // traffic stays in view, and its pages scroll above it.
    tester.view.physicalSize = const Size(800, 441);
    final api = FakeApi();
    final core = CoreController(
      () async => api,
      pollInterval: const Duration(hours: 1),
    );
    await tester.pumpWidget(VpnApp(core: core, settings: AppSettings()));
    core.start();
    await tester.pumpAndSettle();
    expect(find.byType(NavigationRail), findsOneWidget);
    expect(
      tester.getBottomLeft(find.text('Total traffic')).dy,
      lessThanOrEqualTo(441),
    );

    // Just under the computer layout's width, the phone's: nothing
    // runs past the bottom.
    api
      ..systemProxySupported = false
      ..online = false
      ..location = 'JP'
      ..testErrorCode = Failure.locationRefused;
    tester.view.physicalSize = const Size(624, 441);
    await core.refresh();
    await tester.pumpAndSettle();
    expect(find.byType(NavigationRail), findsNothing);
    // Build 2057 (audit F-H10): the location-refused message is a
    // desktop-overview surface (OverviewPage's _ProblemBox) — the
    // phone shell shows the same running state in its bottom bar
    // instead, so the phone half asserts that bar, not the desktop
    // text. The "nothing runs past the bottom" half is the test
    // passing at all: a 31 px shell overflow failed it before.
    // Build 2116 (B1-1): the running session's test FAILED
    // (location refused), so the bar no longer claims
    // 'Connected' for it — unconfirmed reads 'Connecting…'
    // inside the grace window.
    expect(find.text('Connecting…'), findsOneWidget);
    expect(find.text('Connected'), findsNothing);

    await tester.pumpWidget(const SizedBox());
    core.dispose();
  }, variant: TargetPlatformVariant.only(TargetPlatform.windows));

  group('updates', () {
    const page = 'https://github.com/o/r/releases/tag/v9.9.9';

    Future<(FakeApi, CoreController, AppSettings)> pumpUpdates(
      WidgetTester tester, {
      Map<String, Object?>? update,
      List<String> args = const [],
      bool autoUpdate = true,
      Release? found,
    }) async {
      stillMotion(tester);
      tester.view.physicalSize = const Size(1200, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final api = FakeApi()..update = update;
      final core = CoreController(
        () async => api,
        pollInterval: const Duration(hours: 1),
      );
      final settings = AppSettings()..autoUpdate = autoUpdate;
      Updates.start(core, settings, args: args);
      Updates.available.value = found;
      await tester.pumpWidget(VpnApp(core: core, settings: settings));
      core.start();
      await tester.pump();
      await tester.pump();
      return (api, core, settings);
    }

    Future<void> done(WidgetTester tester, CoreController core) async {
      Updates.reset();
      await tester.pumpWidget(const SizedBox());
      core.dispose();
    }

    testWidgets('a copy that does not update itself offers the download', (
      tester,
    ) async {
      final (_, core, _) = await pumpUpdates(
        tester,
        found: const Release('9.9.9', page),
      );
      expect(find.text('Version 9.9.9 is available.'), findsOneWidget);
      expect(find.text('Download'), findsOneWidget);
      expect(find.text('Update'), findsNothing);
      await done(tester, core);
    });

    testWidgets('Update downloads the version, then installs it and quits', (
      tester,
    ) async {
      final (api, core, _) = await pumpUpdates(
        tester,
        update: {'state': 'idle'},
        autoUpdate: false,
        found: const Release('9.9.9', page),
      );
      var quit = 0;
      Updates.quitApp = () async => quit++;
      expect(find.text('Version 9.9.9 is available.'), findsOneWidget);
      await tester.tap(find.text('Update'));
      await tester.pump();
      await tester.pump();
      expect(api.downloads, ['9.9.9']);
      expect(find.text('Downloading version 9.9.9…'), findsOneWidget);
      final bar = tester.widget<LinearProgressIndicator>(
        find.byType(LinearProgressIndicator),
      );
      expect(bar.value, closeTo(0.3, 0.001));
      // Downloaded: it installs at once, as asked, and the app quits.
      api.update = {'state': 'ready', 'version': '9.9.9'};
      await core.refresh();
      await tester.pump();
      expect(api.installs.single.$1, '9.9.9');
      expect(api.installs.single.$2, isEmpty);
      expect(quit, 1);
      await tester.pump();
      expect(
        find.text(
          'Installing version 9.9.9. The app will close and open again.',
        ),
        findsOneWidget,
      );
      await done(tester, core);
    });

    testWidgets('a version downloaded before installs at the start', (
      tester,
    ) async {
      var quit = 0;
      Updates.quitApp = () async => quit++;
      final (api, core, _) = await pumpUpdates(
        tester,
        update: {'state': 'ready', 'version': '9.9.9'},
        args: ['--autostart', '--data-dir=elsewhere'],
      );
      // With the app's own arguments (its data folder too, so the new
      // version opens the same one), and before it connects.
      expect(api.installs.single.$1, '9.9.9');
      expect(api.installs.single.$2, ['--autostart', '--data-dir=elsewhere']);
      expect(Updates.installingAtStart.value, isTrue);
      expect(quit, 1);
      await done(tester, core);
    });

    testWidgets('right after a failed update the start installs nothing', (
      tester,
    ) async {
      final (api, core, _) = await pumpUpdates(
        tester,
        update: {
          'state': 'ready',
          'version': '9.9.9',
          'last': {
            'from': '9.9.8',
            'to': '9.9.9',
            'ok': false,
            'error': 'moving the old data aside: in use',
          },
        },
        found: const Release('9.9.9', page),
      );
      expect(api.installs, isEmpty);
      expect(Updates.installingAtStart.value, isFalse);
      expect(
        find.text(
          "The update to version 9.9.9 didn't finish, so the app went back "
          'to the previous version.',
        ),
        findsOneWidget,
      );
      await done(tester, core);
    });

    testWidgets('without automatic updates nothing installs by itself', (
      tester,
    ) async {
      final (api, core, _) = await pumpUpdates(
        tester,
        update: {'state': 'ready', 'version': '9.9.9'},
        autoUpdate: false,
        found: const Release('9.9.9', page),
      );
      expect(api.installs, isEmpty);
      expect(find.text('Version 9.9.9 is ready to install.'), findsOneWidget);
      // Nor does a version found download.
      Updates.found(const Release('9.9.10', page));
      await tester.pump();
      expect(api.downloads, isEmpty);
      await done(tester, core);
    });

    testWidgets('with automatic updates a version found downloads once', (
      tester,
    ) async {
      final (api, core, _) = await pumpUpdates(
        tester,
        update: {'state': 'idle'},
      );
      Updates.found(const Release('9.9.9', page));
      await tester.pump();
      expect(api.downloads, ['9.9.9']);
      // It failed: not again until the next start.
      api.update = {
        'state': 'failed',
        'version': '9.9.9',
        'error': 'the signature does not match',
      };
      await core.refresh();
      await tester.pump();
      expect(api.downloads, ['9.9.9']);
      expect(find.text("Couldn't update to version 9.9.9."), findsOneWidget);
      expect(find.text('Try again'), findsOneWidget);
      await done(tester, core);
    });

    testWidgets('after an update the home page says what it did', (
      tester,
    ) async {
      final (api, core, _) = await pumpUpdates(
        tester,
        update: {
          'state': 'idle',
          'last': {'from': '9.9.8', 'to': '9.9.9', 'ok': true},
        },
      );
      expect(find.text('Updated to version 9.9.9.'), findsOneWidget);
      await tester.tap(find.byTooltip('Dismiss'));
      await tester.pump();
      expect(find.text('Updated to version 9.9.9.'), findsNothing);
      Updates.resultSeen.value = false;
      api.update = {
        'state': 'idle',
        'last': {
          'from': '9.9.8',
          'to': '9.9.9',
          'ok': false,
          'error': 'moving the old core aside: in use',
        },
      };
      await core.refresh();
      await tester.pump();
      expect(
        find.text(
          "The update to version 9.9.9 didn't finish, so the app went back "
          'to the previous version.',
        ),
        findsOneWidget,
      );
      await done(tester, core);
    });

    test('the status reads the update', () {
      final s = CoreStatus.fromJson({
        'update': {
          'state': 'downloading',
          'version': '1.2.3',
          'done': 25,
          'total': 100,
          'last': {'from': '1.2.2', 'to': '1.2.3', 'ok': false, 'error': 'x'},
        },
      });
      expect(s.update!.downloading, isTrue);
      expect(s.update!.progress, 0.25);
      expect(s.update!.last!.ok, isFalse);
      expect(s.update!.last!.error, 'x');
      expect(CoreStatus.fromJson({}).update, isNull);
      expect(UpdateState.fromJson({'state': 'downloading'}).progress, isNull);
    });
  });

  group('TUN mode', () {
    Future<(FakeApi, CoreController, FakeTunService)> pumpTun(
      WidgetTester tester, {
      String mode = 'clear',
      Map<String, Object?>? tun,
      TunServiceResult result = const TunServiceDone(),
      bool systemProxy = true,
      AppSettings? settings,
    }) async {
      stillMotion(tester);
      tester.view.physicalSize = const Size(1200, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final api = FakeApi()
        ..mode = mode
        ..systemProxySupported = systemProxy
        ..tunSupported = true
        ..tun = tun ?? {'state': 'off', 'installed': false};
      final service = FakeTunService(api, result);
      final core = CoreController(
        () async => api,
        pollInterval: const Duration(hours: 1),
        tunService: service,
      );
      await tester.pumpWidget(
        VpnApp(core: core, settings: settings ?? AppSettings()),
      );
      core.start();
      await tester.pumpAndSettle();
      return (api, core, service);
    }

    Future<void> done(WidgetTester tester, CoreController core) async {
      await tester.pumpWidget(const SizedBox());
      core.dispose();
    }

    testWidgets('is offered only where the core runs it', (tester) async {
      stillMotion(tester);
      tester.view.physicalSize = const Size(1200, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final core = CoreController(
        () async => FakeApi(),
        pollInterval: const Duration(hours: 1),
      );
      await tester.pumpWidget(VpnApp(core: core, settings: AppSettings()));
      core.start();
      await tester.pumpAndSettle();
      expect(find.text('System proxy'), findsWidgets);
      expect(find.text('TUN'), findsNothing);
      await done(tester, core);
    }, variant: TargetPlatformVariant.only(TargetPlatform.windows));

    testWidgets('installs its service on the first choice, then switches', (
      tester,
    ) async {
      final (api, core, service) = await pumpTun(tester);
      // The modes are one track (_ModeSwitch), not segmented buttons.
      expect(find.byType(SegmentedButton<String>), findsNothing);
      await tester.tap(find.text('TUN'));
      await tester.pumpAndSettle();
      expect(service.installs, 1);
      // The reason macOS' prompt shows, in the app's language.
      expect(
        service.prompt,
        'Firefox VPN wants to install the service for TUN mode.',
      );
      expect(api.mode, 'tun');
      api.tun = {'state': 'on', 'installed': true};
      await core.refresh();
      await tester.pumpAndSettle();
      expect(
        find.text('All Windows traffic goes through the VPN.'),
        findsOneWidget,
      );
      // Installed: choosing it again asks for nothing.
      await tester.tap(find.text('Proxy').first);
      await tester.pumpAndSettle();
      await tester.tap(find.text('TUN'));
      await tester.pumpAndSettle();
      expect(service.installs, 1);
      expect(api.mode, 'tun');
      await done(tester, core);
    }, variant: TargetPlatformVariant.only(TargetPlatform.windows));

    // A Linux desktop without a system proxy setting (not GNOME or KDE)
    // still has TUN mode.
    testWidgets('is offered without a system proxy setting', (tester) async {
      final (api, core, service) = await pumpTun(tester, systemProxy: false);
      expect(find.text('System proxy'), findsNothing);
      await tester.tap(find.text('TUN'));
      await tester.pumpAndSettle();
      expect(service.installs, 1);
      expect(api.mode, 'tun');
      api.tun = {'state': 'on', 'installed': true};
      await core.refresh();
      await tester.pumpAndSettle();
      expect(
        find.text('All Linux traffic goes through the VPN.'),
        findsOneWidget,
      );
      // The settings have the same choice.
      await tester.tap(find.text('Settings'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Connection'));
      await tester.pumpAndSettle();
      expect(find.text('Connection mode'), findsOneWidget);
      await done(tester, core);
    }, variant: TargetPlatformVariant.only(TargetPlatform.linux));

    testWidgets('the settings remove the service', (tester) async {
      final (api, core, service) = await pumpTun(
        tester,
        tun: {'state': 'off', 'installed': true},
      );
      await tester.tap(find.text('Settings'));
      await tester.pumpAndSettle();
      // Out of the way: in the Advanced settings, not with TUN mode's.
      expect(find.text('TUN settings'), findsNothing);
      await tester.tap(find.text('Advanced'));
      await tester.pumpAndSettle();
      expect(find.text('Remove the TUN service'), findsOneWidget);
      final remove = find.widgetWithText(OutlinedButton, 'Remove');
      await tester.ensureVisible(remove);
      await tester.pumpAndSettle();
      // Asked first: Cancel keeps it.
      await tester.tap(remove);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(service.removals, 0);
      await tester.tap(remove);
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Remove'));
      await tester.pumpAndSettle();
      expect(service.removals, 1);
      expect(
        service.prompt,
        'Firefox VPN wants to remove the service for TUN mode.',
      );
      expect(find.text('The TUN service was removed.'), findsOneWidget);
      expect(api.tun?['installed'], isFalse);
      await done(tester, core);
    }, variant: TargetPlatformVariant.only(TargetPlatform.windows));

    testWidgets('the TUN settings keep the programs that skip the VPN', (
      tester,
    ) async {
      final (api, core, _) = await pumpTun(
        tester,
        mode: 'tun',
        tun: {'state': 'on', 'installed': true, 'programs_supported': true},
      );
      api.config['tun'] = {
        'programs': [
          {'name': 'steam.exe'},
        ],
      };
      final oldPick = pickProgramFile;
      addTearDown(() => pickProgramFile = oldPick);
      String? pickedTitle;
      pickProgramFile = (title, label) async {
        pickedTitle = '$title / $label';
        return r'C:\Games\Spacewar\Game.exe';
      };
      List<Object?> programs() =>
          (api.config['tun'] as Map)['programs'] as List<Object?>;

      await tester.tap(find.text('Settings'));
      await tester.pumpAndSettle();
      // After Routing.
      final routing = tester.getTopLeft(find.text('Routing')).dy;
      expect(
        tester.getTopLeft(find.text('TUN settings')).dy,
        greaterThan(routing),
      );
      await tester.tap(find.text('TUN settings'));
      await tester.pumpAndSettle();
      expect(find.text('Notice when UDP is blocked'), findsOneWidget);
      // Removing the service is in the Advanced settings, not here.
      expect(find.text('Remove the TUN service'), findsNothing);
      // A program's name reads left to right, from the left, in every
      // language.
      final steam = find.text('steam.exe');
      expect(steam, findsOneWidget);
      expect(tester.widget<Text>(steam).textDirection, TextDirection.ltr);
      expect(find.text('All traffic'), findsOneWidget);

      // Only its UDP, from the row's choice.
      await tester.tap(find.text('All traffic'));
      await tester.pumpAndSettle();
      expect(
        find.text(
          'Only its UDP connects directly; the rest goes through the VPN.',
        ),
        findsOneWidget,
      );
      await tester.tap(find.text('UDP only'));
      await tester.pumpAndSettle();
      expect(programs(), [
        {'name': 'steam.exe', 'udp_only': true},
      ]);

      // The three ways to add one.
      Future<void> add(String way) async {
        await tester.tap(find.text('Add program'));
        await tester.pumpAndSettle();
        await tester.tap(find.text(way));
        await tester.pumpAndSettle();
      }

      // From the open dialog, by its file name, with its path to see.
      await add('Choose a file…');
      expect(pickedTitle, 'Add program / Programs');
      expect(programs(), [
        {'name': 'steam.exe', 'udp_only': true},
        {'name': 'Game.exe', 'path': r'C:\Games\Spacewar\Game.exe'},
      ]);
      expect(find.text(r'C:\Games\Spacewar\Game.exe'), findsOneWidget);
      // The same one again is not added twice.
      await add('Choose a file…');
      expect(programs(), hasLength(2));

      // From the running programs, found with the search; the ones in the
      // list are marked and cannot be picked.
      api.running = [
        {'name': 'steam.exe', 'path': r'C:\Games\Steam\steam.exe'},
        {
          'name': 'Telegram.exe',
          'path': r'C:\Users\u\AppData\Roaming\Telegram Desktop\Telegram.exe',
        },
        {'name': 'curl.exe', 'path': r'C:\Tools\curl.exe'},
      ];
      await add('From running programs');
      expect(find.text('curl.exe'), findsOneWidget);
      await tester.enterText(find.byType(TextField).last, 'tele');
      await tester.pumpAndSettle();
      expect(find.text('curl.exe'), findsNothing);
      await tester.tap(find.text('Telegram.exe'));
      await tester.pumpAndSettle();
      expect(programs().last, {
        'name': 'Telegram.exe',
        'path': r'C:\Users\u\AppData\Roaming\Telegram Desktop\Telegram.exe',
      });

      // By a name with *.
      await add('Type a name…');
      expect(
        find.text(
          "A program's file name, such as steam.exe; * stands for any text (steam* is every Steam program).",
        ),
        findsOneWidget,
      );
      await tester.enterText(find.byType(TextField).last, ' steam* ');
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Add program'));
      await tester.pumpAndSettle();
      expect(programs().last, {'name': 'steam*'});
      expect(programs(), hasLength(4));

      for (final _ in [0, 1, 2, 3]) {
        await tester.tap(find.byTooltip('Remove').first);
        await tester.pumpAndSettle();
      }
      expect(programs(), isEmpty);
      // None running.
      api.running = [];
      await add('From running programs');
      expect(find.text('No other programs are running.'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(find.text('No programs yet.'), findsOneWidget);
      await done(tester, core);
    }, variant: TargetPlatformVariant.only(TargetPlatform.windows));

    testWidgets('a refused call offers to send it directly', (tester) async {
      // Build 2114: the UDP notice defaults OFF now
      // (defaults reset) — this test grades the notice
      // itself, so it turns the setting on.
      final settings = AppSettings()..udpNotice = true;
      final (api, core, _) = await pumpTun(
        tester,
        mode: 'tun',
        settings: settings,
        tun: {
          'state': 'on',
          'installed': true,
          'programs_supported': true,
          'refused_udp': 'Telegram.exe',
          'refused_udp_path': r'C:\Apps\Telegram.exe',
        },
      );
      final card = find.textContaining(
        "tried to make a call or play online, but in TUN mode that traffic (UDP) can't go through the VPN.",
      );
      expect(card, findsOneWidget);
      expect(
        tester.widget<Text>(card).data,
        startsWith('\u2066Telegram\u2069 tried'),
      );
      await tester.tap(find.text('Send its UDP directly'));
      await tester.pumpAndSettle();
      expect((api.config['tun'] as Map)['programs'], [
        {
          'name': 'Telegram.exe',
          'udp_only': true,
          'path': r'C:\Apps\Telegram.exe',
        },
      ]);
      expect(
        find.textContaining('its UDP now connects directly.'),
        findsOneWidget,
      );

      // Another program, and the notice turned off.
      api.tun = {...api.tun!, 'refused_udp': 'Discord.exe'};
      await core.refresh();
      await tester.pumpAndSettle();
      expect(card, findsOneWidget);
      await tester.tap(find.text("Don't show again"));
      await tester.pumpAndSettle();
      expect(settings.udpNotice, isFalse);
      expect(card, findsNothing);

      // Nothing to offer while the TUN is off, or where programs cannot
      // skip it (macOS).
      settings.update(udpNotice: true);
      api.tun = {...api.tun!, 'state': 'starting'};
      await core.refresh();
      await tester.pumpAndSettle();
      expect(card, findsNothing);
      api.tun = {...api.tun!, 'state': 'on', 'programs_supported': false};
      await core.refresh();
      await tester.pumpAndSettle();
      expect(card, findsNothing);
      await done(tester, core);
    }, variant: TargetPlatformVariant.only(TargetPlatform.windows));

    testWidgets('keeps the mode when Windows was not given permission', (
      tester,
    ) async {
      final (api, core, service) = await pumpTun(
        tester,
        result: const TunServiceCancelled(),
      );
      await tester.tap(find.text('TUN'));
      await tester.pumpAndSettle();
      expect(service.installs, 1);
      expect(api.mode, 'clear');
      expect(
        find.text(
          "TUN mode needs administrator permission once. It wasn't given, so the mode didn't change.",
        ),
        findsOneWidget,
      );
      await done(tester, core);
    }, variant: TargetPlatformVariant.only(TargetPlatform.windows));

    testWidgets('says why it does not run, with Install where that helps', (
      tester,
    ) async {
      final (api, core, service) = await pumpTun(
        tester,
        mode: 'tun',
        tun: {'state': 'error', 'code': 'not_running', 'installed': true},
      );
      expect(
        find.text("The TUN service isn't running. Trying again…"),
        findsOneWidget,
      );
      await tester.tap(find.text('Install again'));
      await tester.pumpAndSettle();
      expect(service.installs, 1);

      for (final (code, text, button) in [
        (
          'outdated',
          'The TUN service is older than this app. Install it again to use TUN mode.',
          'Install again',
        ),
        ('missing', "The TUN service isn't installed.", 'Install'),
        (
          'app_outdated',
          'The TUN service is newer than this app. Update the app to use TUN mode.',
          null,
        ),
        ('busy', 'Another copy of Firefox VPN is using TUN mode.', null),
        ('lost', 'TUN mode stopped unexpectedly. Trying again…', null),
        ('failed', "TUN mode couldn't start. Trying again…", null),
      ]) {
        api.tun = {'state': 'error', 'code': code, 'installed': true};
        await core.refresh();
        await tester.pumpAndSettle();
        expect(find.text(text), findsOneWidget, reason: code);
        expect(
          find.text('Install again'),
          button == 'Install again' ? findsOneWidget : findsNothing,
          reason: code,
        );
        expect(
          find.text('Install'),
          button == 'Install' ? findsOneWidget : findsNothing,
          reason: code,
        );
      }
      api.tun = {'state': 'starting', 'installed': true};
      await core.refresh();
      await tester.pumpAndSettle();
      expect(find.text('Starting TUN mode…'), findsOneWidget);
      // Nothing to say while the proxy is off.
      api.on = false;
      await core.refresh();
      await tester.pumpAndSettle();
      expect(find.text('Starting TUN mode…'), findsNothing);
      await done(tester, core);
    }, variant: TargetPlatformVariant.only(TargetPlatform.windows));
  });

  test('the computer uses the VPN with the system proxy or a running TUN', () {
    CoreStatus status(String mode, [String tun = 'off']) =>
        CoreStatus.fromJson({
          'state': {'phase': 'running'},
          'system_proxy': mode,
          'tun_supported': true,
          'tun': {'state': tun, 'installed': true, 'service_version': '1.2.3'},
        });
    expect(status('set').computerUsesVpn, isTrue);
    expect(status('clear').computerUsesVpn, isFalse);
    expect(status('tun').computerUsesVpn, isFalse);
    expect(status('tun', 'on').computerUsesVpn, isTrue);
    final tun = status('tun', 'on').tun!;
    expect(tun.installed, isTrue);
    expect(tun.serviceVersion, '1.2.3');
    expect(CoreStatus.fromJson({}).tun, isNull);
  });
}

/// The TUN service's program, without the system's: an install that works
/// makes the core report it installed. It notes the reason it was given for
/// macOS' prompt.
class FakeTunService implements TunService {
  FakeTunService(this.api, this.result);

  final FakeApi api;
  final TunServiceResult result;
  int installs = 0;
  int removals = 0;
  String? prompt;

  @override
  String get executable => 'firefox-vpn-tun.exe';

  @override
  Future<TunServiceResult> install({String? prompt}) async {
    installs++;
    this.prompt = prompt;
    if (result is TunServiceDone) {
      api.tun = {...?api.tun, 'installed': true};
    }
    return result;
  }

  @override
  Future<TunServiceResult> uninstall({String? prompt}) async {
    removals++;
    this.prompt = prompt;
    if (result is TunServiceDone) {
      api.tun = {...?api.tun, 'installed': false};
    }
    return result;
  }
}
