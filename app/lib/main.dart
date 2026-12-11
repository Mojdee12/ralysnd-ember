import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'app_settings.dart';
import 'core/android_core.dart';
import 'core/core_api.dart';
import 'core/core_controller.dart';
import 'core/updates.dart';
import 'core/core_process.dart';
import 'core/ports.dart';
import 'core/tun_service.dart';
import 'desktop/desktop_integration.dart';
import 'ui/app.dart';
import 'ui/ember/ember_updater.dart';
import 'ui/logs_page.dart';

/// The desktop app starts the core as its child process (`-app`) and stops
/// it on quit. Arguments: `--data-dir=<path>` (default: see
/// [CoreLocator.dataDir]) and `--core=<path>` (default:
/// [CoreProcess.executableFrom], `core\firefox-vpn-core.exe` beside the app).
Future<void> main(List<String> args) async {
  WidgetsFlutterBinding.ensureInitialized();
  if (Platform.isAndroid) return runAndroid();
  final dataDir = CoreLocator.dataDir(args);
  final settings = await AppSettings.load(dataDir);
  final process = CoreProcess(
    executable: CoreProcess.executableFrom(args),
    dataDir: dataDir,
  );
  final core = CoreController(
    process.connect,
    moveStoppedCore: (port) async {
      final listen = await CoreLocator.dashboardListen(dataDir);
      await CoreLocator.setDashboardListen(dataDir, withPort(listen, port));
      process.retryNow();
    },
    retryStoppedCore: () async => process.retryNow(),
    // The TUN mode's service, beside the core.
    tunService: Platform.isWindows || Platform.isLinux || Platform.isMacOS
        ? TunService.besideCore(process.executable)
        : null,
  )..start();
  // Build 2183 (W-REVIEWFIX M-3): verbose logging left ON
  // by a previous run is reset at app start — the Logs
  // page used to be the only trigger, so a stale ON kept
  // recording destinations until the user opened Logs.
  // Fire-and-forget: bounded retries until the core
  // answers, silent on failure (the Logs page stays the
  // backstop).
  unawaited(LogsPage.scheduleVerboseLogsResetAtStartup(core));
  // Back in front: the core tries again at once, not after a wait.
  AppLifecycleListener(onResume: core.retryNow);
  final navigatorKey = GlobalKey<NavigatorState>();
  // Before the desktop's: a version installed at the start goes first.
  Updates.start(core, settings, args: args);
  if (Platform.isWindows || Platform.isLinux || Platform.isMacOS) {
    DesktopIntegration(
      core: core,
      settings: settings,
      process: process,
      navigatorKey: navigatorKey,
      // --hidden: a new version that its update started in the tray.
      startHidden: args.contains('--autostart') || args.contains('--hidden'),
      autostarted: args.contains('--autostart'),
      manageAutostart: !args.any((a) => a.startsWith('--data-dir=')),
    ).start();
  }
  runApp(VpnApp(core: core, settings: settings, navigatorKey: navigatorKey));
}

/// Android: the core runs in this app's process, in a foreground service
/// that keeps the proxy up while the UI is closed.
Future<void> runAndroid() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Edge to edge: the home page's hero colors the status bar.
  await SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      systemNavigationBarColor: Colors.transparent,
    ),
  );
  final dataDir = await AndroidCore.dataDir();
  final settings = await AppSettings.load(dataDir);
  await AndroidCore.loadMode();
  final core = CoreController(
    AndroidCore(dataDir).connect,
    turnOn: AndroidCore.setOn,
  )..start();
  // Build 2183 (W-REVIEWFIX M-3): verbose logging left ON
  // by a previous run is reset at app start — see the
  // desktop entry above; same bounded, silent, Logs-page
  // backstop.
  unawaited(LogsPage.scheduleVerboseLogsResetAtStartup(core));
  AppLifecycleListener(onResume: core.retryNow);
  // Build 2071 (review §3.3): the inherited update checker is
  // NOT started on Android. It polls the upstream repo
  // (armanlife/firefox-vpn-client) every 5 days and can surface
  // a foreign "Firefox-VPN" update in this app. Updates.start
  // also refuses Android itself, so no other entry point can
  // revive it on this platform. The desktop entry above keeps
  // its behaviour.
  // Build 2075: Ember now HAS its own feed — the public
  // GitHub Releases of Mojdee12/ralysnd-ember, where every
  // build is published — so Android gets its own updater
  // (EmberUpdater): a silent check once per 24 h plus the
  // Settings "App updates" panel, downloading and installing
  // from inside the app. The upstream checker stays off.
  EmberUpdater.start(settings, dataDir);
  runApp(VpnApp(core: core, settings: settings));
}
