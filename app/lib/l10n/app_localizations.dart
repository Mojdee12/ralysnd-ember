import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:intl/intl.dart' as intl;

import 'app_localizations_ar.dart';
import 'app_localizations_az.dart';
import 'app_localizations_bn.dart';
import 'app_localizations_en.dart';
import 'app_localizations_es.dart';
import 'app_localizations_fa.dart';
import 'app_localizations_fr.dart';
import 'app_localizations_hu.dart';
import 'app_localizations_id.dart';
import 'app_localizations_pt.dart';
import 'app_localizations_ru.dart';
import 'app_localizations_tr.dart';
import 'app_localizations_vi.dart';
import 'app_localizations_zh.dart';

// ignore_for_file: type=lint

/// Callers can lookup localized strings with an instance of AppLocalizations
/// returned by `AppLocalizations.of(context)`.
///
/// Applications need to include `AppLocalizations.delegate()` in their app's
/// `localizationDelegates` list, and the locales they support in the app's
/// `supportedLocales` list. For example:
///
/// ```dart
/// import 'l10n/app_localizations.dart';
///
/// return MaterialApp(
///   localizationsDelegates: AppLocalizations.localizationsDelegates,
///   supportedLocales: AppLocalizations.supportedLocales,
///   home: MyApplicationHome(),
/// );
/// ```
///
/// ## Update pubspec.yaml
///
/// Please make sure to update your pubspec.yaml to include the following
/// packages:
///
/// ```yaml
/// dependencies:
///   # Internationalization support.
///   flutter_localizations:
///     sdk: flutter
///   intl: any # Use the pinned version from flutter_localizations
///
///   # Rest of dependencies
/// ```
///
/// ## iOS Applications
///
/// iOS applications define key application metadata, including supported
/// locales, in an Info.plist file that is built into the application bundle.
/// To configure the locales supported by your app, you’ll need to edit this
/// file.
///
/// First, open your project’s ios/Runner.xcworkspace Xcode workspace file.
/// Then, in the Project Navigator, open the Info.plist file under the Runner
/// project’s Runner folder.
///
/// Next, select the Information Property List item, select Add Item from the
/// Editor menu, then select Localizations from the pop-up menu.
///
/// Select and expand the newly-created Localizations item then, for each
/// locale your application supports, add a new item and select the locale
/// you wish to add from the pop-up menu in the Value field. This list should
/// be consistent with the languages listed in the AppLocalizations.supportedLocales
/// property.
abstract class AppLocalizations {
  AppLocalizations(String locale)
    : localeName = intl.Intl.canonicalizedLocale(locale.toString());

  final String localeName;

  static AppLocalizations of(BuildContext context) {
    return Localizations.of<AppLocalizations>(context, AppLocalizations)!;
  }

  static const LocalizationsDelegate<AppLocalizations> delegate =
      _AppLocalizationsDelegate();

  /// A list of this localizations delegate along with the default localizations
  /// delegates.
  ///
  /// Returns a list of localizations delegates containing this delegate along with
  /// GlobalMaterialLocalizations.delegate, GlobalCupertinoLocalizations.delegate,
  /// and GlobalWidgetsLocalizations.delegate.
  ///
  /// Additional delegates can be added by appending to this list in
  /// MaterialApp. This list does not have to be used at all if a custom list
  /// of delegates is preferred or required.
  static const List<LocalizationsDelegate<dynamic>> localizationsDelegates =
      <LocalizationsDelegate<dynamic>>[
        delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
      ];

  /// A list of this localizations delegate's supported locales.
  static const List<Locale> supportedLocales = <Locale>[
    Locale('en'),
    Locale('ar'),
    Locale('az'),
    Locale('bn'),
    Locale('es'),
    Locale('fa'),
    Locale('fr'),
    Locale('hu'),
    Locale('id'),
    Locale('pt'),
    Locale('ru'),
    Locale('tr'),
    Locale('vi'),
    Locale('zh'),
    Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hant'),
  ];

  /// No description provided for @appTitle.
  ///
  /// In en, this message translates to:
  /// **'Ralysnd Ember'**
  String get appTitle;

  /// No description provided for @navOverview.
  ///
  /// In en, this message translates to:
  /// **'Overview'**
  String get navOverview;

  /// No description provided for @navAccounts.
  ///
  /// In en, this message translates to:
  /// **'Accounts'**
  String get navAccounts;

  /// No description provided for @navSettings.
  ///
  /// In en, this message translates to:
  /// **'Settings'**
  String get navSettings;

  /// No description provided for @stateConnected.
  ///
  /// In en, this message translates to:
  /// **'Connected'**
  String get stateConnected;

  /// No description provided for @stateConnecting.
  ///
  /// In en, this message translates to:
  /// **'Connecting…'**
  String get stateConnecting;

  /// No description provided for @stateWaiting.
  ///
  /// In en, this message translates to:
  /// **'Waiting'**
  String get stateWaiting;

  /// No description provided for @waitingForAccount.
  ///
  /// In en, this message translates to:
  /// **'Add a Firefox Account on the Accounts page to connect.'**
  String get waitingForAccount;

  /// Home hint while the proxy waits: accounts exist, but every one is turned off.
  ///
  /// In en, this message translates to:
  /// **'All accounts are turned off. Turn one on in Accounts.'**
  String get waitingForEnabledAccount;

  /// No description provided for @stateError.
  ///
  /// In en, this message translates to:
  /// **'Error'**
  String get stateError;

  /// No description provided for @stateUnknown.
  ///
  /// In en, this message translates to:
  /// **'Unknown'**
  String get stateUnknown;

  /// No description provided for @restartProxy.
  ///
  /// In en, this message translates to:
  /// **'Restart the proxy'**
  String get restartProxy;

  /// No description provided for @copied.
  ///
  /// In en, this message translates to:
  /// **'Copied {value}'**
  String copied(String value);

  /// No description provided for @activeAccount.
  ///
  /// In en, this message translates to:
  /// **'Active account'**
  String get activeAccount;

  /// No description provided for @noActiveAccount.
  ///
  /// In en, this message translates to:
  /// **'No active account'**
  String get noActiveAccount;

  /// No description provided for @quotaNotRead.
  ///
  /// In en, this message translates to:
  /// **'Quota not read yet'**
  String get quotaNotRead;

  /// No description provided for @unlimited.
  ///
  /// In en, this message translates to:
  /// **'Unlimited'**
  String get unlimited;

  /// No description provided for @usedOf.
  ///
  /// In en, this message translates to:
  /// **'{used} of {limit} used'**
  String usedOf(String used, String limit);

  /// No description provided for @resets.
  ///
  /// In en, this message translates to:
  /// **'resets {date}'**
  String resets(String date);

  /// No description provided for @switchAt.
  ///
  /// In en, this message translates to:
  /// **'Switches account at {percent}%'**
  String switchAt(int percent);

  /// No description provided for @publicIp.
  ///
  /// In en, this message translates to:
  /// **'Public IP'**
  String get publicIp;

  /// No description provided for @testConnection.
  ///
  /// In en, this message translates to:
  /// **'Test connection'**
  String get testConnection;

  /// No description provided for @testing.
  ///
  /// In en, this message translates to:
  /// **'Testing…'**
  String get testing;

  /// No description provided for @testFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed'**
  String get testFailed;

  /// No description provided for @milliseconds.
  ///
  /// In en, this message translates to:
  /// **'{value} ms'**
  String milliseconds(int value);

  /// No description provided for @justNow.
  ///
  /// In en, this message translates to:
  /// **'just now'**
  String get justNow;

  /// No description provided for @minutesAgo.
  ///
  /// In en, this message translates to:
  /// **'{n} min ago'**
  String minutesAgo(int n);

  /// No description provided for @hoursAgo.
  ///
  /// In en, this message translates to:
  /// **'{n} h ago'**
  String hoursAgo(int n);

  /// No description provided for @daysAgo.
  ///
  /// In en, this message translates to:
  /// **'{count, plural, =1{1 day ago} other{{count} days ago}}'**
  String daysAgo(int count);

  /// No description provided for @atTime.
  ///
  /// In en, this message translates to:
  /// **'at {time}'**
  String atTime(String time);

  /// No description provided for @durationDays.
  ///
  /// In en, this message translates to:
  /// **'{d}d {h}h'**
  String durationDays(int d, int h);

  /// No description provided for @durationHours.
  ///
  /// In en, this message translates to:
  /// **'{h}h {m}m'**
  String durationHours(int h, int m);

  /// No description provided for @durationMinutes.
  ///
  /// In en, this message translates to:
  /// **'{m}m {s}s'**
  String durationMinutes(int m, int s);

  /// No description provided for @durationSeconds.
  ///
  /// In en, this message translates to:
  /// **'{s}s'**
  String durationSeconds(int s);

  /// No description provided for @accountsGuide.
  ///
  /// In en, this message translates to:
  /// **'Each Firefox Account has {size} of data a month. You can add several: when one runs out, the app moves to the next one by itself.'**
  String accountsGuide(String size);

  /// No description provided for @accountsOrderNote.
  ///
  /// In en, this message translates to:
  /// **'In the order of this list: each up to {percent}%, the last one until its data runs out.'**
  String accountsOrderNote(int percent);

  /// No description provided for @addAccount.
  ///
  /// In en, this message translates to:
  /// **'Add account'**
  String get addAccount;

  /// No description provided for @lowQuotaNotice.
  ///
  /// In en, this message translates to:
  /// **'The current account is running out of data ({left} left). Add another account to get {size} more.'**
  String lowQuotaNotice(String left, String size);

  /// No description provided for @noAccounts.
  ///
  /// In en, this message translates to:
  /// **'No accounts yet'**
  String get noAccounts;

  /// No description provided for @noAccountsHint.
  ///
  /// In en, this message translates to:
  /// **'Add a Firefox Account to connect.'**
  String get noAccountsHint;

  /// No description provided for @createAccountTitle.
  ///
  /// In en, this message translates to:
  /// **'Don\'t have a Firefox Account?'**
  String get createAccountTitle;

  /// No description provided for @createAccountHint.
  ///
  /// In en, this message translates to:
  /// **'Create one for free at accounts.firefox.com, then come back and press Add account.'**
  String get createAccountHint;

  /// No description provided for @moveUp.
  ///
  /// In en, this message translates to:
  /// **'Move up'**
  String get moveUp;

  /// No description provided for @moveDown.
  ///
  /// In en, this message translates to:
  /// **'Move down'**
  String get moveDown;

  /// No description provided for @statusActive.
  ///
  /// In en, this message translates to:
  /// **'Active'**
  String get statusActive;

  /// No description provided for @statusReady.
  ///
  /// In en, this message translates to:
  /// **'Ready'**
  String get statusReady;

  /// No description provided for @statusNeedsSignIn.
  ///
  /// In en, this message translates to:
  /// **'Needs sign-in'**
  String get statusNeedsSignIn;

  /// No description provided for @statusReserved.
  ///
  /// In en, this message translates to:
  /// **'Reserved'**
  String get statusReserved;

  /// No description provided for @statusUnavailable.
  ///
  /// In en, this message translates to:
  /// **'Unavailable'**
  String get statusUnavailable;

  /// No description provided for @statusUnavailableUntil.
  ///
  /// In en, this message translates to:
  /// **'Unavailable until {date}'**
  String statusUnavailableUntil(String date);

  /// No description provided for @statusDisabled.
  ///
  /// In en, this message translates to:
  /// **'Disabled'**
  String get statusDisabled;

  /// No description provided for @statusEnabled.
  ///
  /// In en, this message translates to:
  /// **'Enabled'**
  String get statusEnabled;

  /// No description provided for @useNow.
  ///
  /// In en, this message translates to:
  /// **'Use now'**
  String get useNow;

  /// No description provided for @signInAgain.
  ///
  /// In en, this message translates to:
  /// **'Sign in again'**
  String get signInAgain;

  /// An account set aside at the switch threshold (percent, the setting) while the next account is used.
  ///
  /// In en, this message translates to:
  /// **'Used {percent}% of its data, so the next account took over.'**
  String reasonQuotaThreshold(int percent);

  /// No description provided for @reasonQuotaExhausted.
  ///
  /// In en, this message translates to:
  /// **'This month\'s data is used up; it is used again after the monthly reset.'**
  String get reasonQuotaExhausted;

  /// No description provided for @reasonSignInRequired.
  ///
  /// In en, this message translates to:
  /// **'Sign in again to use this account.'**
  String get reasonSignInRequired;

  /// No description provided for @reasonSignInConfirm.
  ///
  /// In en, this message translates to:
  /// **'Mozilla asks to confirm the sign-in: press Sign in again (only the code is needed).'**
  String get reasonSignInConfirm;

  /// No description provided for @reasonSignInFailed.
  ///
  /// In en, this message translates to:
  /// **'Automatic sign-in failed ({detail}). Sign in again.'**
  String reasonSignInFailed(String detail);

  /// No description provided for @reasonSignInWait.
  ///
  /// In en, this message translates to:
  /// **'The last automatic sign-in stopped working soon after; the next try is at {time}.'**
  String reasonSignInWait(String time);

  /// No description provided for @reasonSignInRetry.
  ///
  /// In en, this message translates to:
  /// **'Automatic sign-in could not finish ({detail}); trying again at {time}.'**
  String reasonSignInRetry(String detail, String time);

  /// No description provided for @reasonNotEntitled.
  ///
  /// In en, this message translates to:
  /// **'Mozilla refused this account; trying again later.'**
  String get reasonNotEntitled;

  /// No description provided for @more.
  ///
  /// In en, this message translates to:
  /// **'More'**
  String get more;

  /// No description provided for @refreshQuota.
  ///
  /// In en, this message translates to:
  /// **'Refresh quota'**
  String get refreshQuota;

  /// No description provided for @remove.
  ///
  /// In en, this message translates to:
  /// **'Remove'**
  String get remove;

  /// No description provided for @removeTitle.
  ///
  /// In en, this message translates to:
  /// **'Remove account?'**
  String get removeTitle;

  /// No description provided for @removeBody.
  ///
  /// In en, this message translates to:
  /// **'{name} and its saved sign-in will be removed from this computer. You can add it again later.'**
  String removeBody(String name);

  /// No description provided for @unlimitedQuota.
  ///
  /// In en, this message translates to:
  /// **'Unlimited quota'**
  String get unlimitedQuota;

  /// No description provided for @signInTitle.
  ///
  /// In en, this message translates to:
  /// **'Sign in'**
  String get signInTitle;

  /// No description provided for @signInIntro.
  ///
  /// In en, this message translates to:
  /// **'Sign in with a Firefox Account.'**
  String get signInIntro;

  /// No description provided for @email.
  ///
  /// In en, this message translates to:
  /// **'Email'**
  String get email;

  /// No description provided for @emailInvalid.
  ///
  /// In en, this message translates to:
  /// **'Enter the account email'**
  String get emailInvalid;

  /// No description provided for @password.
  ///
  /// In en, this message translates to:
  /// **'Password'**
  String get password;

  /// No description provided for @passwordEmpty.
  ///
  /// In en, this message translates to:
  /// **'Enter the password'**
  String get passwordEmpty;

  /// No description provided for @show.
  ///
  /// In en, this message translates to:
  /// **'Show'**
  String get show;

  /// No description provided for @hide.
  ///
  /// In en, this message translates to:
  /// **'Hide'**
  String get hide;

  /// No description provided for @signIn.
  ///
  /// In en, this message translates to:
  /// **'Sign in'**
  String get signIn;

  /// No description provided for @continueLabel.
  ///
  /// In en, this message translates to:
  /// **'Continue'**
  String get continueLabel;

  /// No description provided for @done.
  ///
  /// In en, this message translates to:
  /// **'Done'**
  String get done;

  /// No description provided for @close.
  ///
  /// In en, this message translates to:
  /// **'Close'**
  String get close;

  /// No description provided for @cancel.
  ///
  /// In en, this message translates to:
  /// **'Cancel'**
  String get cancel;

  /// No description provided for @tryAgain.
  ///
  /// In en, this message translates to:
  /// **'Try again'**
  String get tryAgain;

  /// No description provided for @signingIn.
  ///
  /// In en, this message translates to:
  /// **'Signing in…'**
  String get signingIn;

  /// No description provided for @accountReady.
  ///
  /// In en, this message translates to:
  /// **'Account ready'**
  String get accountReady;

  /// No description provided for @accountReadyHint.
  ///
  /// In en, this message translates to:
  /// **'It joined the end of the account order.'**
  String get accountReadyHint;

  /// No description provided for @captchaLabel.
  ///
  /// In en, this message translates to:
  /// **'Characters in the image'**
  String get captchaLabel;

  /// No description provided for @codeLabel.
  ///
  /// In en, this message translates to:
  /// **'Code'**
  String get codeLabel;

  /// No description provided for @captchaBroken.
  ///
  /// In en, this message translates to:
  /// **'The CAPTCHA image could not be shown.'**
  String get captchaBroken;

  /// No description provided for @stepEmailCode.
  ///
  /// In en, this message translates to:
  /// **'Mozilla emailed a code to {email}. Enter it here.'**
  String stepEmailCode(String email);

  /// No description provided for @stepTotp.
  ///
  /// In en, this message translates to:
  /// **'Enter the code from your authenticator app.'**
  String get stepTotp;

  /// No description provided for @stepUnblockCode.
  ///
  /// In en, this message translates to:
  /// **'Mozilla finds this sign-in unusual and emailed an unblock code to {email}. Enter it here.'**
  String stepUnblockCode(String email);

  /// No description provided for @stepCaptcha.
  ///
  /// In en, this message translates to:
  /// **'Type the characters in the image.'**
  String get stepCaptcha;

  /// No description provided for @stepEmailLink.
  ///
  /// In en, this message translates to:
  /// **'Open the confirmation link Mozilla emailed to {email}. This continues by itself.'**
  String stepEmailLink(String email);

  /// No description provided for @signInFailed.
  ///
  /// In en, this message translates to:
  /// **'The account was not added.'**
  String get signInFailed;

  /// No description provided for @signInCancelled.
  ///
  /// In en, this message translates to:
  /// **'Sign-in cancelled.'**
  String get signInCancelled;

  /// No description provided for @signInNoAccount.
  ///
  /// In en, this message translates to:
  /// **'No Firefox Account exists for this email.'**
  String get signInNoAccount;

  /// No description provided for @signInNoAccountHint.
  ///
  /// In en, this message translates to:
  /// **'Check the email, or create a free Firefox Account with it on Mozilla\'s site, confirm it from your inbox, then add it here.'**
  String get signInNoAccountHint;

  /// No description provided for @createAccountButton.
  ///
  /// In en, this message translates to:
  /// **'Create a Firefox Account'**
  String get createAccountButton;

  /// No description provided for @signInWrongPassword.
  ///
  /// In en, this message translates to:
  /// **'Incorrect password.'**
  String get signInWrongPassword;

  /// Sign-in failed: the Firefox Account was made with Google or Apple sign-in and has no password (FxA errno 210).
  ///
  /// In en, this message translates to:
  /// **'This account has no password: it was made with Google or Apple sign-in. Set a password, then sign in here with it.'**
  String get signInNoPassword;

  /// Button in place of Try again after signInNoPassword; opens Mozilla's page to set a password.
  ///
  /// In en, this message translates to:
  /// **'Set a password'**
  String get setPasswordButton;

  /// No description provided for @signInTooManyAttempts.
  ///
  /// In en, this message translates to:
  /// **'Too many attempts. Wait a while and try again.'**
  String get signInTooManyAttempts;

  /// No description provided for @signInUnblockRejected.
  ///
  /// In en, this message translates to:
  /// **'The unblock code was not accepted. Use the code from the latest email from Mozilla.'**
  String get signInUnblockRejected;

  /// No description provided for @signInWrongCode.
  ///
  /// In en, this message translates to:
  /// **'Wrong or expired code. Use the code from the latest email from Mozilla; an older code stops working when a new one is sent.'**
  String get signInWrongCode;

  /// No description provided for @signInWrongTotp.
  ///
  /// In en, this message translates to:
  /// **'Wrong code. Enter the code the authenticator app shows now.'**
  String get signInWrongTotp;

  /// No description provided for @signInTooManyCodes.
  ///
  /// In en, this message translates to:
  /// **'Too many wrong codes. Start the sign-in again.'**
  String get signInTooManyCodes;

  /// No description provided for @signInTimedOut.
  ///
  /// In en, this message translates to:
  /// **'The sign-in took too long. Start it again.'**
  String get signInTimedOut;

  /// No description provided for @signInNetwork.
  ///
  /// In en, this message translates to:
  /// **'Mozilla could not be reached. Check your internet and try again.'**
  String get signInNetwork;

  /// No description provided for @coreConnecting.
  ///
  /// In en, this message translates to:
  /// **'Connecting to the core…'**
  String get coreConnecting;

  /// No description provided for @coreLost.
  ///
  /// In en, this message translates to:
  /// **'Lost the connection to the core. Retrying…'**
  String get coreLost;

  /// No description provided for @cantReachCore.
  ///
  /// In en, this message translates to:
  /// **'Can\'t reach the core'**
  String get cantReachCore;

  /// No description provided for @startingCore.
  ///
  /// In en, this message translates to:
  /// **'Starting the core…'**
  String get startingCore;

  /// No description provided for @retry.
  ///
  /// In en, this message translates to:
  /// **'Retry'**
  String get retry;

  /// No description provided for @errNoCore.
  ///
  /// In en, this message translates to:
  /// **'The core program was not found next to the app ({path}).'**
  String errNoCore(String path);

  /// No description provided for @errCoreExited.
  ///
  /// In en, this message translates to:
  /// **'The core stopped: {detail}'**
  String errCoreExited(String detail);

  /// No description provided for @errNotAnswering.
  ///
  /// In en, this message translates to:
  /// **'The core is not answering.'**
  String get errNotAnswering;

  /// No description provided for @errRefused.
  ///
  /// In en, this message translates to:
  /// **'The core refused the app; it may belong to another copy.'**
  String get errRefused;

  /// No description provided for @settingsTitle.
  ///
  /// In en, this message translates to:
  /// **'Settings'**
  String get settingsTitle;

  /// No description provided for @sectionGeneral.
  ///
  /// In en, this message translates to:
  /// **'General'**
  String get sectionGeneral;

  /// No description provided for @language.
  ///
  /// In en, this message translates to:
  /// **'Language'**
  String get language;

  /// No description provided for @languageSystem.
  ///
  /// In en, this message translates to:
  /// **'System default'**
  String get languageSystem;

  /// No description provided for @theme.
  ///
  /// In en, this message translates to:
  /// **'Theme'**
  String get theme;

  /// No description provided for @themeSystem.
  ///
  /// In en, this message translates to:
  /// **'System'**
  String get themeSystem;

  /// No description provided for @themeLight.
  ///
  /// In en, this message translates to:
  /// **'Light'**
  String get themeLight;

  /// No description provided for @themeDark.
  ///
  /// In en, this message translates to:
  /// **'Dark'**
  String get themeDark;

  /// No description provided for @closeBehavior.
  ///
  /// In en, this message translates to:
  /// **'When closing the window'**
  String get closeBehavior;

  /// No description provided for @closeAsk.
  ///
  /// In en, this message translates to:
  /// **'Ask every time'**
  String get closeAsk;

  /// No description provided for @closeTray.
  ///
  /// In en, this message translates to:
  /// **'Minimize to the tray'**
  String get closeTray;

  /// No description provided for @closeQuit.
  ///
  /// In en, this message translates to:
  /// **'Quit the app'**
  String get closeQuit;

  /// No description provided for @sectionConnection.
  ///
  /// In en, this message translates to:
  /// **'Connection'**
  String get sectionConnection;

  /// No description provided for @localProxy.
  ///
  /// In en, this message translates to:
  /// **'Local proxy'**
  String get localProxy;

  /// No description provided for @systemProxy.
  ///
  /// In en, this message translates to:
  /// **'System proxy'**
  String get systemProxy;

  /// No description provided for @sectionRouting.
  ///
  /// In en, this message translates to:
  /// **'Routing'**
  String get sectionRouting;

  /// No description provided for @routingDirect.
  ///
  /// In en, this message translates to:
  /// **'Direct connection for local sites'**
  String get routingDirect;

  /// No description provided for @routingDirectHint.
  ///
  /// In en, this message translates to:
  /// **'Sites and IPs of the chosen country skip the VPN: they open faster and save quota.'**
  String get routingDirectHint;

  /// No description provided for @region.
  ///
  /// In en, this message translates to:
  /// **'Country'**
  String get region;

  /// No description provided for @regionIr.
  ///
  /// In en, this message translates to:
  /// **'Iran'**
  String get regionIr;

  /// No description provided for @regionCn.
  ///
  /// In en, this message translates to:
  /// **'China'**
  String get regionCn;

  /// No description provided for @regionRu.
  ///
  /// In en, this message translates to:
  /// **'Russia'**
  String get regionRu;

  /// No description provided for @regionAf.
  ///
  /// In en, this message translates to:
  /// **'Afghanistan'**
  String get regionAf;

  /// No description provided for @regionTr.
  ///
  /// In en, this message translates to:
  /// **'Turkey'**
  String get regionTr;

  /// No description provided for @regionId.
  ///
  /// In en, this message translates to:
  /// **'Indonesia'**
  String get regionId;

  /// No description provided for @regionBr.
  ///
  /// In en, this message translates to:
  /// **'Brazil'**
  String get regionBr;

  /// No description provided for @regionNone.
  ///
  /// In en, this message translates to:
  /// **'None'**
  String get regionNone;

  /// No description provided for @saved.
  ///
  /// In en, this message translates to:
  /// **'Saved'**
  String get saved;

  /// No description provided for @dataFolder.
  ///
  /// In en, this message translates to:
  /// **'Data folder'**
  String get dataFolder;

  /// No description provided for @openFolder.
  ///
  /// In en, this message translates to:
  /// **'Open folder'**
  String get openFolder;

  /// No description provided for @unofficialNote.
  ///
  /// In en, this message translates to:
  /// **'Unofficial client. Not affiliated with Mozilla.'**
  String get unofficialNote;

  /// No description provided for @closeTitle.
  ///
  /// In en, this message translates to:
  /// **'Close the window?'**
  String get closeTitle;

  /// No description provided for @closeBody.
  ///
  /// In en, this message translates to:
  /// **'In the tray, the VPN stays connected. Quitting turns it off.'**
  String get closeBody;

  /// No description provided for @rememberChoice.
  ///
  /// In en, this message translates to:
  /// **'Remember my choice'**
  String get rememberChoice;

  /// No description provided for @minimizeToTray.
  ///
  /// In en, this message translates to:
  /// **'Minimize to tray'**
  String get minimizeToTray;

  /// No description provided for @quit.
  ///
  /// In en, this message translates to:
  /// **'Quit'**
  String get quit;

  /// No description provided for @trayOpen.
  ///
  /// In en, this message translates to:
  /// **'Open'**
  String get trayOpen;

  /// No description provided for @trayQuit.
  ///
  /// In en, this message translates to:
  /// **'Quit'**
  String get trayQuit;

  /// No description provided for @trayProxyOnly.
  ///
  /// In en, this message translates to:
  /// **'Proxy service only'**
  String get trayProxyOnly;

  /// No description provided for @traySetSystemProxy.
  ///
  /// In en, this message translates to:
  /// **'Set system proxy'**
  String get traySetSystemProxy;

  /// No description provided for @errPortInUse.
  ///
  /// In en, this message translates to:
  /// **'Port {port} is used by another program, so the app cannot reach its core.'**
  String errPortInUse(String port);

  /// No description provided for @proxyPortInUse.
  ///
  /// In en, this message translates to:
  /// **'Port {port} is used by another program, so the proxy cannot start.'**
  String proxyPortInUse(String port);

  /// No description provided for @changePort.
  ///
  /// In en, this message translates to:
  /// **'Change port'**
  String get changePort;

  /// No description provided for @portDialogTitle.
  ///
  /// In en, this message translates to:
  /// **'Choose a port'**
  String get portDialogTitle;

  /// No description provided for @portDialogBody.
  ///
  /// In en, this message translates to:
  /// **'Port {port} is taken. A free port is suggested below; you can type another one.'**
  String portDialogBody(String port);

  /// No description provided for @portChangeBody.
  ///
  /// In en, this message translates to:
  /// **'Apps connect to this port. Choose one from 1024 to 65535.'**
  String get portChangeBody;

  /// No description provided for @portLabel.
  ///
  /// In en, this message translates to:
  /// **'Port'**
  String get portLabel;

  /// No description provided for @portInvalid.
  ///
  /// In en, this message translates to:
  /// **'Enter a port from 1024 to 65535'**
  String get portInvalid;

  /// No description provided for @portBusy.
  ///
  /// In en, this message translates to:
  /// **'This port is in use too'**
  String get portBusy;

  /// No description provided for @portInUse.
  ///
  /// In en, this message translates to:
  /// **'Another program uses this port'**
  String get portInUse;

  /// No description provided for @save.
  ///
  /// In en, this message translates to:
  /// **'Save'**
  String get save;

  /// No description provided for @proxyPort.
  ///
  /// In en, this message translates to:
  /// **'Proxy port'**
  String get proxyPort;

  /// No description provided for @appPort.
  ///
  /// In en, this message translates to:
  /// **'App port'**
  String get appPort;

  /// No description provided for @welcomeTitle.
  ///
  /// In en, this message translates to:
  /// **'Welcome'**
  String get welcomeTitle;

  /// No description provided for @welcomeBody.
  ///
  /// In en, this message translates to:
  /// **'Choose your language and your country. Sites of your country open directly, without the VPN, which is faster and saves quota.'**
  String get welcomeBody;

  /// No description provided for @start.
  ///
  /// In en, this message translates to:
  /// **'Start'**
  String get start;

  /// No description provided for @routingSuggestTitle.
  ///
  /// In en, this message translates to:
  /// **'Route {country} directly?'**
  String routingSuggestTitle(String country);

  /// No description provided for @routingSuggestBody.
  ///
  /// In en, this message translates to:
  /// **'Sites and IPs of {country} would open directly, without the VPN. You can change this in Routing.'**
  String routingSuggestBody(String country);

  /// No description provided for @yes.
  ///
  /// In en, this message translates to:
  /// **'Yes'**
  String get yes;

  /// No description provided for @notNow.
  ///
  /// In en, this message translates to:
  /// **'Not now'**
  String get notNow;

  /// No description provided for @navServers.
  ///
  /// In en, this message translates to:
  /// **'Servers'**
  String get navServers;

  /// No description provided for @navLogs.
  ///
  /// In en, this message translates to:
  /// **'Logs'**
  String get navLogs;

  /// No description provided for @realDelay.
  ///
  /// In en, this message translates to:
  /// **'Real delay'**
  String get realDelay;

  /// No description provided for @noticePort.
  ///
  /// In en, this message translates to:
  /// **'Mozilla\'s proxy does not connect to port {port}. Only ports 80, 443, 8080 and 8443 go through the VPN.'**
  String noticePort(String port);

  /// No description provided for @noticeCommand.
  ///
  /// In en, this message translates to:
  /// **'An app asked for UDP (games, voice and video calls). Mozilla\'s proxy carries TCP only, so it cannot go through.'**
  String get noticeCommand;

  /// No description provided for @noticeTimes.
  ///
  /// In en, this message translates to:
  /// **'{count} times, last {time}'**
  String noticeTimes(int count, String time);

  /// No description provided for @dismiss.
  ///
  /// In en, this message translates to:
  /// **'Dismiss'**
  String get dismiss;

  /// No description provided for @modeRecommended.
  ///
  /// In en, this message translates to:
  /// **'Recommended'**
  String get modeRecommended;

  /// No description provided for @modeFastest.
  ///
  /// In en, this message translates to:
  /// **'Fastest'**
  String get modeFastest;

  /// No description provided for @modeRecommendedHint.
  ///
  /// In en, this message translates to:
  /// **'Mozilla picks the location for you.'**
  String get modeRecommendedHint;

  /// No description provided for @modeFastestHint.
  ///
  /// In en, this message translates to:
  /// **'The location with the lowest delay at each connection.'**
  String get modeFastestHint;

  /// No description provided for @testDelay.
  ///
  /// In en, this message translates to:
  /// **'Test real delay'**
  String get testDelay;

  /// No description provided for @testingDelay.
  ///
  /// In en, this message translates to:
  /// **'Testing… this can take a minute'**
  String get testingDelay;

  /// No description provided for @search.
  ///
  /// In en, this message translates to:
  /// **'Search'**
  String get search;

  /// No description provided for @noAnswer.
  ///
  /// In en, this message translates to:
  /// **'No answer'**
  String get noAnswer;

  /// No description provided for @testedAgo.
  ///
  /// In en, this message translates to:
  /// **'Tested {ago}'**
  String testedAgo(String ago);

  /// No description provided for @delaySummary.
  ///
  /// In en, this message translates to:
  /// **'{answered} of {total} answered'**
  String delaySummary(int answered, int total);

  /// No description provided for @noServers.
  ///
  /// In en, this message translates to:
  /// **'No servers yet. They appear once the core reaches Mozilla.'**
  String get noServers;

  /// No description provided for @levelAll.
  ///
  /// In en, this message translates to:
  /// **'All'**
  String get levelAll;

  /// No description provided for @filter.
  ///
  /// In en, this message translates to:
  /// **'Filter'**
  String get filter;

  /// No description provided for @follow.
  ///
  /// In en, this message translates to:
  /// **'Auto-scroll'**
  String get follow;

  /// No description provided for @clear.
  ///
  /// In en, this message translates to:
  /// **'Clear'**
  String get clear;

  /// No description provided for @copyAll.
  ///
  /// In en, this message translates to:
  /// **'Copy'**
  String get copyAll;

  /// No description provided for @logsCopied.
  ///
  /// In en, this message translates to:
  /// **'Logs copied'**
  String get logsCopied;

  /// No description provided for @noLogs.
  ///
  /// In en, this message translates to:
  /// **'No log lines yet.'**
  String get noLogs;

  /// No description provided for @sectionAccounts.
  ///
  /// In en, this message translates to:
  /// **'Account switching'**
  String get sectionAccounts;

  /// No description provided for @switchThreshold.
  ///
  /// In en, this message translates to:
  /// **'Switch account at'**
  String get switchThreshold;

  /// No description provided for @switchThresholdHint.
  ///
  /// In en, this message translates to:
  /// **'The next account takes over when this share of the quota is used.'**
  String get switchThresholdHint;

  /// No description provided for @sectionDns.
  ///
  /// In en, this message translates to:
  /// **'DNS'**
  String get sectionDns;

  /// No description provided for @dnsPreset.
  ///
  /// In en, this message translates to:
  /// **'DNS servers'**
  String get dnsPreset;

  /// No description provided for @dnsSystem.
  ///
  /// In en, this message translates to:
  /// **'System'**
  String get dnsSystem;

  /// No description provided for @dnsAuto.
  ///
  /// In en, this message translates to:
  /// **'Auto (Cloudflare, Google, Quad9)'**
  String get dnsAuto;

  /// No description provided for @dnsCustom.
  ///
  /// In en, this message translates to:
  /// **'Custom'**
  String get dnsCustom;

  /// No description provided for @dnsCustomHint.
  ///
  /// In en, this message translates to:
  /// **'One per line: https://…/dns-query, tls://…, or an IP address.'**
  String get dnsCustomHint;

  /// No description provided for @dnsFallback.
  ///
  /// In en, this message translates to:
  /// **'Fall back to the system DNS'**
  String get dnsFallback;

  /// No description provided for @testDns.
  ///
  /// In en, this message translates to:
  /// **'Test DNS'**
  String get testDns;

  /// No description provided for @transport.
  ///
  /// In en, this message translates to:
  /// **'Protocol'**
  String get transport;

  /// No description provided for @transportH3.
  ///
  /// In en, this message translates to:
  /// **'HTTP/3 (QUIC)'**
  String get transportH3;

  /// No description provided for @transportH2.
  ///
  /// In en, this message translates to:
  /// **'HTTP/2 (TCP)'**
  String get transportH2;

  /// No description provided for @directRules.
  ///
  /// In en, this message translates to:
  /// **'Direct'**
  String get directRules;

  /// No description provided for @directRulesHint.
  ///
  /// In en, this message translates to:
  /// **'Sites and addresses in this list open without the VPN, straight through your own internet. The chosen country\'s rules are already here: add, change, or remove lines. Choosing another country replaces them with its own.'**
  String get directRulesHint;

  /// No description provided for @restoreRegionRules.
  ///
  /// In en, this message translates to:
  /// **'Restore the region\'s rules'**
  String get restoreRegionRules;

  /// No description provided for @blockRules.
  ///
  /// In en, this message translates to:
  /// **'Block'**
  String get blockRules;

  /// No description provided for @blockRulesHint.
  ///
  /// In en, this message translates to:
  /// **'Sites and addresses in this list do not open at all, neither directly nor through the VPN: for ads, or sites you never want reached.'**
  String get blockRulesHint;

  /// No description provided for @rulesTitle.
  ///
  /// In en, this message translates to:
  /// **'Rules'**
  String get rulesTitle;

  /// No description provided for @ruleSyntaxTitle.
  ///
  /// In en, this message translates to:
  /// **'How to write a rule'**
  String get ruleSyntaxTitle;

  /// No description provided for @resolveDomains.
  ///
  /// In en, this message translates to:
  /// **'Look up names for IP rules'**
  String get resolveDomains;

  /// No description provided for @routingLists.
  ///
  /// In en, this message translates to:
  /// **'Geo files'**
  String get routingLists;

  /// No description provided for @listSource.
  ///
  /// In en, this message translates to:
  /// **'List source'**
  String get listSource;

  /// No description provided for @listSourceCustom.
  ///
  /// In en, this message translates to:
  /// **'Set by hand'**
  String get listSourceCustom;

  /// No description provided for @listsUpdatedAgo.
  ///
  /// In en, this message translates to:
  /// **'Updated {ago}'**
  String listsUpdatedAgo(String ago);

  /// No description provided for @updateLists.
  ///
  /// In en, this message translates to:
  /// **'Update the geo files'**
  String get updateLists;

  /// No description provided for @listsUpdated.
  ///
  /// In en, this message translates to:
  /// **'The geo files were updated.'**
  String get listsUpdated;

  /// No description provided for @testDestination.
  ///
  /// In en, this message translates to:
  /// **'Test a destination'**
  String get testDestination;

  /// No description provided for @destinationHint.
  ///
  /// In en, this message translates to:
  /// **'A name, an address, or a URL'**
  String get destinationHint;

  /// No description provided for @check.
  ///
  /// In en, this message translates to:
  /// **'Check'**
  String get check;

  /// No description provided for @routeDirect.
  ///
  /// In en, this message translates to:
  /// **'Goes directly'**
  String get routeDirect;

  /// No description provided for @routeProxy.
  ///
  /// In en, this message translates to:
  /// **'Goes through the VPN'**
  String get routeProxy;

  /// No description provided for @routeBlock.
  ///
  /// In en, this message translates to:
  /// **'Blocked'**
  String get routeBlock;

  /// No description provided for @ruleMatched.
  ///
  /// In en, this message translates to:
  /// **'Rule: {rule}'**
  String ruleMatched(String rule);

  /// No description provided for @portRefusedNote.
  ///
  /// In en, this message translates to:
  /// **'Mozilla\'s proxy does not connect to this port.'**
  String get portRefusedNote;

  /// No description provided for @sectionAdvanced.
  ///
  /// In en, this message translates to:
  /// **'Advanced'**
  String get sectionAdvanced;

  /// No description provided for @listenAddress.
  ///
  /// In en, this message translates to:
  /// **'Listen on'**
  String get listenAddress;

  /// No description provided for @listenLocal.
  ///
  /// In en, this message translates to:
  /// **'127.0.0.1 · this device only'**
  String get listenLocal;

  /// No description provided for @listenAll.
  ///
  /// In en, this message translates to:
  /// **'0.0.0.0 · all networks (LAN)'**
  String get listenAll;

  /// No description provided for @proxyUsername.
  ///
  /// In en, this message translates to:
  /// **'Proxy username'**
  String get proxyUsername;

  /// No description provided for @proxyPassword.
  ///
  /// In en, this message translates to:
  /// **'Proxy password'**
  String get proxyPassword;

  /// No description provided for @proxyLoginHint.
  ///
  /// In en, this message translates to:
  /// **'Apps must sign in with these. Leave both empty for no login.'**
  String get proxyLoginHint;

  /// No description provided for @loginBothOrNone.
  ///
  /// In en, this message translates to:
  /// **'Fill in both, or leave both empty.'**
  String get loginBothOrNone;

  /// No description provided for @proxyLogin.
  ///
  /// In en, this message translates to:
  /// **'Proxy login'**
  String get proxyLogin;

  /// No description provided for @idleSleep.
  ///
  /// In en, this message translates to:
  /// **'Sleep when idle after'**
  String get idleSleep;

  /// No description provided for @sleepNever.
  ///
  /// In en, this message translates to:
  /// **'Never'**
  String get sleepNever;

  /// No description provided for @sleepMinutes.
  ///
  /// In en, this message translates to:
  /// **'{count} minutes'**
  String sleepMinutes(int count);

  /// No description provided for @sleepHour.
  ///
  /// In en, this message translates to:
  /// **'1 hour'**
  String get sleepHour;

  /// No description provided for @showPublicIp.
  ///
  /// In en, this message translates to:
  /// **'Show the public IP'**
  String get showPublicIp;

  /// No description provided for @speedInNotification.
  ///
  /// In en, this message translates to:
  /// **'Show speed in the notification'**
  String get speedInNotification;

  /// No description provided for @liveTraffic.
  ///
  /// In en, this message translates to:
  /// **'Live traffic'**
  String get liveTraffic;

  /// No description provided for @totalTraffic.
  ///
  /// In en, this message translates to:
  /// **'Total traffic'**
  String get totalTraffic;

  /// No description provided for @verboseLogs.
  ///
  /// In en, this message translates to:
  /// **'Detailed logs'**
  String get verboseLogs;

  /// No description provided for @verboseLogsWarning.
  ///
  /// In en, this message translates to:
  /// **'Detailed logs record every destination you connect to.'**
  String get verboseLogsWarning;

  /// No description provided for @webDashboard.
  ///
  /// In en, this message translates to:
  /// **'Web dashboard'**
  String get webDashboard;

  /// No description provided for @webDashboardOpen.
  ///
  /// In en, this message translates to:
  /// **'Open'**
  String get webDashboardOpen;

  /// No description provided for @webDashboardHint.
  ///
  /// In en, this message translates to:
  /// **'Advanced settings and more tools'**
  String get webDashboardHint;

  /// No description provided for @numberInvalid.
  ///
  /// In en, this message translates to:
  /// **'Enter a number from {min} to {max}'**
  String numberInvalid(int min, int max);

  /// No description provided for @notifySwitchedTitle.
  ///
  /// In en, this message translates to:
  /// **'Switched account'**
  String get notifySwitchedTitle;

  /// No description provided for @notifySwitchedBody.
  ///
  /// In en, this message translates to:
  /// **'Now using {name}.'**
  String notifySwitchedBody(String name);

  /// No description provided for @notifySignInTitle.
  ///
  /// In en, this message translates to:
  /// **'Sign-in needed'**
  String get notifySignInTitle;

  /// No description provided for @notifySignInBody.
  ///
  /// In en, this message translates to:
  /// **'An account must be signed in again on the Accounts page.'**
  String get notifySignInBody;

  /// No description provided for @navAbout.
  ///
  /// In en, this message translates to:
  /// **'About'**
  String get navAbout;

  /// No description provided for @appVersionLabel.
  ///
  /// In en, this message translates to:
  /// **'App version'**
  String get appVersionLabel;

  /// No description provided for @coreVersionLabel.
  ///
  /// In en, this message translates to:
  /// **'Core version'**
  String get coreVersionLabel;

  /// No description provided for @checkUpdates.
  ///
  /// In en, this message translates to:
  /// **'Check for updates'**
  String get checkUpdates;

  /// No description provided for @checkingUpdates.
  ///
  /// In en, this message translates to:
  /// **'Checking…'**
  String get checkingUpdates;

  /// No description provided for @upToDate.
  ///
  /// In en, this message translates to:
  /// **'You have the latest version.'**
  String get upToDate;

  /// No description provided for @updateAvailable.
  ///
  /// In en, this message translates to:
  /// **'Version {version} is available.'**
  String updateAvailable(String version);

  /// No description provided for @download.
  ///
  /// In en, this message translates to:
  /// **'Download'**
  String get download;

  /// No description provided for @updateCheckFailed.
  ///
  /// In en, this message translates to:
  /// **'Could not check for updates: {error}'**
  String updateCheckFailed(String error);

  /// No description provided for @updateNow.
  ///
  /// In en, this message translates to:
  /// **'Update'**
  String get updateNow;

  /// No description provided for @updateDownloading.
  ///
  /// In en, this message translates to:
  /// **'Downloading version {version}…'**
  String updateDownloading(String version);

  /// No description provided for @updateReady.
  ///
  /// In en, this message translates to:
  /// **'Version {version} is ready to install.'**
  String updateReady(String version);

  /// No description provided for @updateInstalling.
  ///
  /// In en, this message translates to:
  /// **'Installing version {version}. The app will close and open again.'**
  String updateInstalling(String version);

  /// No description provided for @updateFailed.
  ///
  /// In en, this message translates to:
  /// **'Couldn\'t update to version {version}.'**
  String updateFailed(String version);

  /// No description provided for @updateDone.
  ///
  /// In en, this message translates to:
  /// **'Updated to version {version}.'**
  String updateDone(String version);

  /// No description provided for @updateRolledBack.
  ///
  /// In en, this message translates to:
  /// **'The update to version {version} didn\'t finish, so the app went back to the previous version.'**
  String updateRolledBack(String version);

  /// No description provided for @autoUpdate.
  ///
  /// In en, this message translates to:
  /// **'Update automatically'**
  String get autoUpdate;

  /// No description provided for @autoUpdateHint.
  ///
  /// In en, this message translates to:
  /// **'New versions download in the background and install the next time the app opens.'**
  String get autoUpdateHint;

  /// No description provided for @repoNotSet.
  ///
  /// In en, this message translates to:
  /// **'The GitHub repository is not set yet.'**
  String get repoNotSet;

  /// No description provided for @sourceCode.
  ///
  /// In en, this message translates to:
  /// **'Source code'**
  String get sourceCode;

  /// No description provided for @tapToConnect.
  ///
  /// In en, this message translates to:
  /// **'Click to connect'**
  String get tapToConnect;

  /// No description provided for @tapToDisconnect.
  ///
  /// In en, this message translates to:
  /// **'Click to disconnect'**
  String get tapToDisconnect;

  /// No description provided for @startOnBoot.
  ///
  /// In en, this message translates to:
  /// **'Start on boot'**
  String get startOnBoot;

  /// No description provided for @connectOnStartup.
  ///
  /// In en, this message translates to:
  /// **'Connect on startup'**
  String get connectOnStartup;

  /// No description provided for @proxyServiceActive.
  ///
  /// In en, this message translates to:
  /// **'Proxy service active'**
  String get proxyServiceActive;

  /// No description provided for @navHome.
  ///
  /// In en, this message translates to:
  /// **'Home'**
  String get navHome;

  /// No description provided for @groupApp.
  ///
  /// In en, this message translates to:
  /// **'App'**
  String get groupApp;

  /// No description provided for @stateOff.
  ///
  /// In en, this message translates to:
  /// **'Disconnected'**
  String get stateOff;

  /// No description provided for @tapToConnectPhone.
  ///
  /// In en, this message translates to:
  /// **'Tap to connect'**
  String get tapToConnectPhone;

  /// No description provided for @tapToDisconnectPhone.
  ///
  /// In en, this message translates to:
  /// **'Tap to disconnect'**
  String get tapToDisconnectPhone;

  /// No description provided for @lanAddress.
  ///
  /// In en, this message translates to:
  /// **'LAN {address}'**
  String lanAddress(String address);

  /// No description provided for @recommendedLocation.
  ///
  /// In en, this message translates to:
  /// **'Recommended location'**
  String get recommendedLocation;

  /// No description provided for @dataLeftOf.
  ///
  /// In en, this message translates to:
  /// **'of {limit}'**
  String dataLeftOf(String limit);

  /// No description provided for @homeLocation.
  ///
  /// In en, this message translates to:
  /// **'Location'**
  String get homeLocation;

  /// No description provided for @connectedTo.
  ///
  /// In en, this message translates to:
  /// **'Connected to'**
  String get connectedTo;

  /// No description provided for @vpnNotAllowed.
  ///
  /// In en, this message translates to:
  /// **'The VPN needs your permission. Tap the button again and allow it.'**
  String get vpnNotAllowed;

  /// No description provided for @dataUsedTitle.
  ///
  /// In en, this message translates to:
  /// **'Data used'**
  String get dataUsedTitle;

  /// No description provided for @bypassApps.
  ///
  /// In en, this message translates to:
  /// **'Per-app proxy'**
  String get bypassApps;

  /// No description provided for @connectRetrying.
  ///
  /// In en, this message translates to:
  /// **'Couldn\'t connect. Check your internet.'**
  String get connectRetrying;

  /// No description provided for @failUnreachable.
  ///
  /// In en, this message translates to:
  /// **'Mozilla\'s servers are blocked on this internet. Try another internet connection.'**
  String get failUnreachable;

  /// No description provided for @failRefused.
  ///
  /// In en, this message translates to:
  /// **'Mozilla\'s server refused the connection. Try again in a few minutes.'**
  String get failRefused;

  /// No description provided for @failLocationRefused.
  ///
  /// In en, this message translates to:
  /// **'This country isn\'t open to your account. Choose another country.'**
  String get failLocationRefused;

  /// No description provided for @useRecommendedLocation.
  ///
  /// In en, this message translates to:
  /// **'Use the recommended location'**
  String get useRecommendedLocation;

  /// No description provided for @exitMismatch.
  ///
  /// In en, this message translates to:
  /// **'You chose {chosen}, but your IP is in {exit}.'**
  String exitMismatch(String exit, String chosen);

  /// No description provided for @failSignIn.
  ///
  /// In en, this message translates to:
  /// **'This account\'s sign-in has expired. Sign in again on the Accounts page.'**
  String get failSignIn;

  /// No description provided for @failQuota.
  ///
  /// In en, this message translates to:
  /// **'This month\'s data is used up. Add another account.'**
  String get failQuota;

  /// No description provided for @failNotEntitled.
  ///
  /// In en, this message translates to:
  /// **'Mozilla doesn\'t let this account use the VPN. Add another account.'**
  String get failNotEntitled;

  /// No description provided for @failRegion.
  ///
  /// In en, this message translates to:
  /// **'Mozilla doesn\'t offer its service in your country.'**
  String get failRegion;

  /// No description provided for @failServer.
  ///
  /// In en, this message translates to:
  /// **'Mozilla\'s service has a temporary problem. The app tries again by itself.'**
  String get failServer;

  /// No description provided for @failNoAccount.
  ///
  /// In en, this message translates to:
  /// **'No account is ready. Open the Accounts page.'**
  String get failNoAccount;

  /// No description provided for @failTestSite.
  ///
  /// In en, this message translates to:
  /// **'Connected to the server, but sites don\'t open. Try another country.'**
  String get failTestSite;

  /// No description provided for @failOther.
  ///
  /// In en, this message translates to:
  /// **'Couldn\'t connect. Try again.'**
  String get failOther;

  /// No description provided for @failNoInternet.
  ///
  /// In en, this message translates to:
  /// **'No internet. Check Wi-Fi or mobile data.'**
  String get failNoInternet;

  /// The home page while the core waits for a network before connecting (state code waiting_for_network).
  ///
  /// In en, this message translates to:
  /// **'Waiting for an internet connection…'**
  String get waitingForNetwork;

  /// The home page after the proxy failed to start on its port for a reason other than another program holding it, such as a port Windows reserves (state code start_failed), with a Change port button.
  ///
  /// In en, this message translates to:
  /// **'The proxy couldn\'t start on port {port}. Choose another port.'**
  String proxyStartFailed(String port);

  /// No description provided for @connectionSettings.
  ///
  /// In en, this message translates to:
  /// **'Connection settings'**
  String get connectionSettings;

  /// No description provided for @appModeExclude.
  ///
  /// In en, this message translates to:
  /// **'Bypass selected apps'**
  String get appModeExclude;

  /// No description provided for @appModeInclude.
  ///
  /// In en, this message translates to:
  /// **'Proxy selected apps'**
  String get appModeInclude;

  /// No description provided for @appModeExcludeHint.
  ///
  /// In en, this message translates to:
  /// **'Selected apps connect directly, not through the VPN: for example banking apps that refuse foreign addresses.'**
  String get appModeExcludeHint;

  /// No description provided for @appModeIncludeHint.
  ///
  /// In en, this message translates to:
  /// **'Only the selected apps go through the VPN; the others connect directly.'**
  String get appModeIncludeHint;

  /// No description provided for @fromRegionList.
  ///
  /// In en, this message translates to:
  /// **'Suggested: on the {region} list'**
  String fromRegionList(String region);

  /// No description provided for @modeProxy.
  ///
  /// In en, this message translates to:
  /// **'Proxy'**
  String get modeProxy;

  /// No description provided for @connectionMode.
  ///
  /// In en, this message translates to:
  /// **'Connection mode'**
  String get connectionMode;

  /// No description provided for @modeProxyHint.
  ///
  /// In en, this message translates to:
  /// **'Only apps set up to use the proxy go through it.'**
  String get modeProxyHint;

  /// No description provided for @modeSystemProxyHint.
  ///
  /// In en, this message translates to:
  /// **'Windows and most apps go through the proxy.'**
  String get modeSystemProxyHint;

  /// No description provided for @modeSystemProxyHintOther.
  ///
  /// In en, this message translates to:
  /// **'Browsers and most apps go through the proxy.'**
  String get modeSystemProxyHintOther;

  /// No description provided for @suggestedApps.
  ///
  /// In en, this message translates to:
  /// **'Suggested apps'**
  String get suggestedApps;

  /// No description provided for @showSystemApps.
  ///
  /// In en, this message translates to:
  /// **'Show system apps'**
  String get showSystemApps;

  /// No description provided for @suggestedAdded.
  ///
  /// In en, this message translates to:
  /// **'{count, plural, =0{The suggested apps are already selected} =1{1 suggested app selected} other{{count} suggested apps selected}}'**
  String suggestedAdded(int count);

  /// No description provided for @autoSection.
  ///
  /// In en, this message translates to:
  /// **'Automatic'**
  String get autoSection;

  /// No description provided for @locationsSection.
  ///
  /// In en, this message translates to:
  /// **'Locations'**
  String get locationsSection;

  /// No description provided for @dnsSummaryOk.
  ///
  /// In en, this message translates to:
  /// **'Encrypted DNS works'**
  String get dnsSummaryOk;

  /// No description provided for @dnsSummaryFailed.
  ///
  /// In en, this message translates to:
  /// **'{count, plural, =1{1 name did not resolve} other{{count} names did not resolve}}'**
  String dnsSummaryFailed(int count);

  /// No description provided for @dnsVia.
  ///
  /// In en, this message translates to:
  /// **'via {server}'**
  String dnsVia(String server);

  /// No description provided for @dnsSummaryDiffers.
  ///
  /// In en, this message translates to:
  /// **'{count, plural, =1{Your network\'s DNS answered 1 name with a filtering address. This app does not use it for them.} other{Your network\'s DNS answered {count} names with a filtering address. This app does not use it for them.}}'**
  String dnsSummaryDiffers(int count);

  /// No description provided for @dnsAnswer.
  ///
  /// In en, this message translates to:
  /// **'Answer:'**
  String get dnsAnswer;

  /// No description provided for @dnsNetworkAnswer.
  ///
  /// In en, this message translates to:
  /// **'Network DNS:'**
  String get dnsNetworkAnswer;

  /// No description provided for @dnsFiltered.
  ///
  /// In en, this message translates to:
  /// **'filtered'**
  String get dnsFiltered;

  /// No description provided for @rulesSyntaxTitle.
  ///
  /// In en, this message translates to:
  /// **'One rule per line'**
  String get rulesSyntaxTitle;

  /// No description provided for @ruleDomain.
  ///
  /// In en, this message translates to:
  /// **'The site and its subdomains'**
  String get ruleDomain;

  /// No description provided for @ruleFull.
  ///
  /// In en, this message translates to:
  /// **'Exactly this name'**
  String get ruleFull;

  /// No description provided for @ruleKeyword.
  ///
  /// In en, this message translates to:
  /// **'Names that contain the word'**
  String get ruleKeyword;

  /// No description provided for @ruleGeosite.
  ///
  /// In en, this message translates to:
  /// **'Sites of a tag in the geo files'**
  String get ruleGeosite;

  /// No description provided for @ruleGeoip.
  ///
  /// In en, this message translates to:
  /// **'Addresses of a country in the geo files'**
  String get ruleGeoip;

  /// No description provided for @ruleIp.
  ///
  /// In en, this message translates to:
  /// **'An address or a network'**
  String get ruleIp;

  /// Phone connection mode: every app on the phone goes through the VPN.
  ///
  /// In en, this message translates to:
  /// **'VPN'**
  String get modeVpn;

  /// Phone connection mode: no VPN; only apps set up to use the local proxy. Also shown before the proxy address on the home page.
  ///
  /// In en, this message translates to:
  /// **'Proxy only'**
  String get modeProxyOnly;

  /// Shown at once, in red, when the phone has neither Wi-Fi nor mobile data.
  ///
  /// In en, this message translates to:
  /// **'No internet connection. Turn on Wi-Fi or mobile data.'**
  String get noNetwork;

  /// No description provided for @blockAds.
  ///
  /// In en, this message translates to:
  /// **'Block ads'**
  String get blockAds;

  /// The home page when another program (another VPN or proxy) replaced the system proxy the app set (status system_proxy_taken).
  ///
  /// In en, this message translates to:
  /// **'Another program set the system proxy to {address}, so traffic doesn\'t go through the VPN.'**
  String systemProxyTakenBy(String address);

  /// No description provided for @systemProxyTakenOff.
  ///
  /// In en, this message translates to:
  /// **'Another program turned the system proxy off, so traffic doesn\'t go through the VPN.'**
  String get systemProxyTakenOff;

  /// No description provided for @setSystemProxyAgain.
  ///
  /// In en, this message translates to:
  /// **'Set it again'**
  String get setSystemProxyAgain;

  /// The connection mode that sends every app through the VPN with a TUN adapter (system_proxy.mode tun).
  ///
  /// In en, this message translates to:
  /// **'TUN'**
  String get modeTun;

  /// Under the TUN mode on the home page; os is osWindows, osLinux, or osMacos.
  ///
  /// In en, this message translates to:
  /// **'All {os} traffic goes through the VPN.'**
  String modeTunHint(String os);

  /// No description provided for @osWindows.
  ///
  /// In en, this message translates to:
  /// **'Windows'**
  String get osWindows;

  /// No description provided for @osLinux.
  ///
  /// In en, this message translates to:
  /// **'Linux'**
  String get osLinux;

  /// No description provided for @osMacos.
  ///
  /// In en, this message translates to:
  /// **'macOS'**
  String get osMacos;

  /// No description provided for @tunInstallWaiting.
  ///
  /// In en, this message translates to:
  /// **'Waiting for permission to install the TUN service…'**
  String get tunInstallWaiting;

  /// No description provided for @tunInstallCancelled.
  ///
  /// In en, this message translates to:
  /// **'TUN mode needs administrator permission once. It wasn\'t given, so the mode didn\'t change.'**
  String get tunInstallCancelled;

  /// No description provided for @tunInstallFailed.
  ///
  /// In en, this message translates to:
  /// **'Couldn\'t install the TUN service: {error}'**
  String tunInstallFailed(String error);

  /// No description provided for @tunStarting.
  ///
  /// In en, this message translates to:
  /// **'Starting TUN mode…'**
  String get tunStarting;

  /// No description provided for @tunFailed.
  ///
  /// In en, this message translates to:
  /// **'TUN mode couldn\'t start. Trying again…'**
  String get tunFailed;

  /// No description provided for @tunLost.
  ///
  /// In en, this message translates to:
  /// **'TUN mode stopped unexpectedly. Trying again…'**
  String get tunLost;

  /// No description provided for @tunNotRunning.
  ///
  /// In en, this message translates to:
  /// **'The TUN service isn\'t running. Trying again…'**
  String get tunNotRunning;

  /// No description provided for @tunMissing.
  ///
  /// In en, this message translates to:
  /// **'The TUN service isn\'t installed.'**
  String get tunMissing;

  /// No description provided for @tunOutdated.
  ///
  /// In en, this message translates to:
  /// **'The TUN service is older than this app. Install it again to use TUN mode.'**
  String get tunOutdated;

  /// No description provided for @tunAppOutdated.
  ///
  /// In en, this message translates to:
  /// **'The TUN service is newer than this app. Update the app to use TUN mode.'**
  String get tunAppOutdated;

  /// No description provided for @tunBusy.
  ///
  /// In en, this message translates to:
  /// **'Another copy of Firefox VPN is using TUN mode.'**
  String get tunBusy;

  /// No description provided for @tunInstall.
  ///
  /// In en, this message translates to:
  /// **'Install'**
  String get tunInstall;

  /// No description provided for @tunInstallAgain.
  ///
  /// In en, this message translates to:
  /// **'Install again'**
  String get tunInstallAgain;

  /// No description provided for @trayTunMode.
  ///
  /// In en, this message translates to:
  /// **'TUN mode (all apps)'**
  String get trayTunMode;

  /// No description provided for @removeTunService.
  ///
  /// In en, this message translates to:
  /// **'Remove the TUN service'**
  String get removeTunService;

  /// No description provided for @removeTunServiceHint.
  ///
  /// In en, this message translates to:
  /// **'Removes the system service that TUN mode uses. Choosing TUN again installs it again.'**
  String get removeTunServiceHint;

  /// No description provided for @tunServiceRemoved.
  ///
  /// In en, this message translates to:
  /// **'The TUN service was removed.'**
  String get tunServiceRemoved;

  /// macOS: the reason its administrator password prompt shows when the app installs the TUN mode's service.
  ///
  /// In en, this message translates to:
  /// **'Firefox VPN wants to install the service for TUN mode.'**
  String get tunInstallPrompt;

  /// macOS: the reason its administrator password prompt shows when the app removes the TUN mode's service while the service does not run.
  ///
  /// In en, this message translates to:
  /// **'Firefox VPN wants to remove the service for TUN mode.'**
  String get tunRemovePrompt;

  /// No description provided for @tunRemoveFailed.
  ///
  /// In en, this message translates to:
  /// **'Couldn\'t remove the TUN service: {error}'**
  String tunRemoveFailed(String error);

  /// The computer's settings section for TUN mode, after Routing.
  ///
  /// In en, this message translates to:
  /// **'TUN settings'**
  String get sectionTun;

  /// No description provided for @tunPrograms.
  ///
  /// In en, this message translates to:
  /// **'Programs that bypass the VPN'**
  String get tunPrograms;

  /// No description provided for @tunProgramsHint.
  ///
  /// In en, this message translates to:
  /// **'They connect directly, not through Mozilla. Only for programs that work without a VPN.'**
  String get tunProgramsHint;

  /// No description provided for @tunProgramsEmpty.
  ///
  /// In en, this message translates to:
  /// **'No programs yet.'**
  String get tunProgramsEmpty;

  /// No description provided for @addProgram.
  ///
  /// In en, this message translates to:
  /// **'Add program'**
  String get addProgram;

  /// The kind of file the program picker shows (on Windows, .exe files).
  ///
  /// In en, this message translates to:
  /// **'Programs'**
  String get programFiles;

  /// No description provided for @tunProgramAll.
  ///
  /// In en, this message translates to:
  /// **'All traffic'**
  String get tunProgramAll;

  /// No description provided for @tunProgramAllHint.
  ///
  /// In en, this message translates to:
  /// **'The whole program connects directly.'**
  String get tunProgramAllHint;

  /// No description provided for @tunProgramUdp.
  ///
  /// In en, this message translates to:
  /// **'UDP only'**
  String get tunProgramUdp;

  /// No description provided for @tunProgramUdpHint.
  ///
  /// In en, this message translates to:
  /// **'Only its UDP connects directly; the rest goes through the VPN.'**
  String get tunProgramUdpHint;

  /// No description provided for @udpNoticeSetting.
  ///
  /// In en, this message translates to:
  /// **'Notice when UDP is blocked'**
  String get udpNoticeSetting;

  /// A card on the home page in TUN mode when a program's UDP was refused.
  ///
  /// In en, this message translates to:
  /// **'{program} tried to make a call or play online, but in TUN mode that traffic (UDP) can\'t go through the VPN.'**
  String udpNoticeBody(String program);

  /// No description provided for @udpNoticeAction.
  ///
  /// In en, this message translates to:
  /// **'Send its UDP directly'**
  String get udpNoticeAction;

  /// No description provided for @dontShowAgain.
  ///
  /// In en, this message translates to:
  /// **'Don\'t show again'**
  String get dontShowAgain;

  /// No description provided for @udpDirectAdded.
  ///
  /// In en, this message translates to:
  /// **'{program}: its UDP now connects directly.'**
  String udpDirectAdded(String program);

  /// TUN settings, Add program: the first of three ways (then a file, then a name).
  ///
  /// In en, this message translates to:
  /// **'From running programs'**
  String get addRunningProgram;

  /// No description provided for @addProgramFile.
  ///
  /// In en, this message translates to:
  /// **'Choose a file…'**
  String get addProgramFile;

  /// No description provided for @addProgramName.
  ///
  /// In en, this message translates to:
  /// **'Type a name…'**
  String get addProgramName;

  /// No description provided for @programNameHint.
  ///
  /// In en, this message translates to:
  /// **'A program\'s file name, such as steam.exe; * stands for any text (steam* is every Steam program).'**
  String get programNameHint;

  /// No description provided for @runningProgramsEmpty.
  ///
  /// In en, this message translates to:
  /// **'No other programs are running.'**
  String get runningProgramsEmpty;

  /// No description provided for @tabLog.
  ///
  /// In en, this message translates to:
  /// **'Log'**
  String get tabLog;

  /// Logs page: the tab that lists the proxy's connections (GET /api/connections).
  ///
  /// In en, this message translates to:
  /// **'Connections'**
  String get tabConnections;

  /// No description provided for @connectionsEmpty.
  ///
  /// In en, this message translates to:
  /// **'No connections yet.'**
  String get connectionsEmpty;

  /// No description provided for @connectionsOpen.
  ///
  /// In en, this message translates to:
  /// **'{count} open'**
  String connectionsOpen(int count);

  /// No description provided for @connTime.
  ///
  /// In en, this message translates to:
  /// **'Time'**
  String get connTime;

  /// No description provided for @connRoute.
  ///
  /// In en, this message translates to:
  /// **'Rule'**
  String get connRoute;

  /// No description provided for @connDestination.
  ///
  /// In en, this message translates to:
  /// **'Destination'**
  String get connDestination;

  /// How the client came: SOCKS5, HTTP, or TUN.
  ///
  /// In en, this message translates to:
  /// **'Inbound'**
  String get connInbound;

  /// TCP or UDP.
  ///
  /// In en, this message translates to:
  /// **'Protocol'**
  String get connProtocol;

  /// No description provided for @connColumns.
  ///
  /// In en, this message translates to:
  /// **'Columns'**
  String get connColumns;

  /// No description provided for @connTraffic.
  ///
  /// In en, this message translates to:
  /// **'Traffic'**
  String get connTraffic;

  /// No description provided for @connDuration.
  ///
  /// In en, this message translates to:
  /// **'Duration'**
  String get connDuration;

  /// No description provided for @connRouteVpn.
  ///
  /// In en, this message translates to:
  /// **'Proxy'**
  String get connRouteVpn;

  /// No description provided for @connRouteDirect.
  ///
  /// In en, this message translates to:
  /// **'Direct'**
  String get connRouteDirect;

  /// No description provided for @connRouteBlocked.
  ///
  /// In en, this message translates to:
  /// **'Blocked'**
  String get connRouteBlocked;

  /// Mozilla's proxy connects to ports 80, 443, 8080, and 8443 only.
  ///
  /// In en, this message translates to:
  /// **'Port refused'**
  String get connRoutePort;

  /// No description provided for @connRouteFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed'**
  String get connRouteFailed;

  /// No description provided for @accountsTitle.
  ///
  /// In en, this message translates to:
  /// **'My accounts'**
  String get accountsTitle;

  /// No description provided for @activeBadge.
  ///
  /// In en, this message translates to:
  /// **'Active'**
  String get activeBadge;

  /// No description provided for @addByPaste.
  ///
  /// In en, this message translates to:
  /// **'Add from clipboard'**
  String get addByPaste;

  /// No description provided for @addByQr.
  ///
  /// In en, this message translates to:
  /// **'Scan QR code'**
  String get addByQr;

  /// No description provided for @addFirefoxAccount.
  ///
  /// In en, this message translates to:
  /// **'Add Firefox account'**
  String get addFirefoxAccount;

  /// No description provided for @addManual.
  ///
  /// In en, this message translates to:
  /// **'Add manually'**
  String get addManual;

  /// No description provided for @addSubscription.
  ///
  /// In en, this message translates to:
  /// **'Add subscription'**
  String get addSubscription;

  /// No description provided for @addressRequired.
  ///
  /// In en, this message translates to:
  /// **'Enter the server address.'**
  String get addressRequired;

  /// No description provided for @allServers.
  ///
  /// In en, this message translates to:
  /// **'All servers'**
  String get allServers;

  /// No description provided for @allSettings.
  ///
  /// In en, this message translates to:
  /// **'All settings'**
  String get allSettings;

  /// No description provided for @allowInsecure.
  ///
  /// In en, this message translates to:
  /// **'Allow insecure (skip certificate check)'**
  String get allowInsecure;

  /// No description provided for @autoRotation.
  ///
  /// In en, this message translates to:
  /// **'Auto-rotation'**
  String get autoRotation;

  /// No description provided for @backupData.
  ///
  /// In en, this message translates to:
  /// **'Back up V2Ray data'**
  String get backupData;

  /// No description provided for @blockDomains.
  ///
  /// In en, this message translates to:
  /// **'Blocked domains (direct block list)'**
  String get blockDomains;

  /// No description provided for @chooseServer.
  ///
  /// In en, this message translates to:
  /// **'Choose a server'**
  String get chooseServer;

  /// No description provided for @chooseServerSub.
  ///
  /// In en, this message translates to:
  /// **'Or let the smart pick find the fastest'**
  String get chooseServerSub;

  /// No description provided for @closeAction.
  ///
  /// In en, this message translates to:
  /// **'Close'**
  String get closeAction;

  /// No description provided for @connectionSection.
  ///
  /// In en, this message translates to:
  /// **'Connection'**
  String get connectionSection;

  /// No description provided for @copyLink.
  ///
  /// In en, this message translates to:
  /// **'Copy link'**
  String get copyLink;

  /// No description provided for @coreLogs.
  ///
  /// In en, this message translates to:
  /// **'Core logs'**
  String get coreLogs;

  /// No description provided for @customRules.
  ///
  /// In en, this message translates to:
  /// **'Custom routing rules'**
  String get customRules;

  /// No description provided for @daysLeft.
  ///
  /// In en, this message translates to:
  /// **'{days} days left'**
  String daysLeft(String days);

  /// No description provided for @delayTest.
  ///
  /// In en, this message translates to:
  /// **'Real delay test'**
  String get delayTest;

  /// No description provided for @deleteProfile.
  ///
  /// In en, this message translates to:
  /// **'Delete config'**
  String get deleteProfile;

  /// No description provided for @deleteSubscription.
  ///
  /// In en, this message translates to:
  /// **'Delete subscription'**
  String get deleteSubscription;

  /// No description provided for @directDomains.
  ///
  /// In en, this message translates to:
  /// **'Direct domains'**
  String get directDomains;

  /// No description provided for @directIps.
  ///
  /// In en, this message translates to:
  /// **'Direct IPs / CIDR'**
  String get directIps;

  /// No description provided for @dnsSection.
  ///
  /// In en, this message translates to:
  /// **'DNS'**
  String get dnsSection;

  /// No description provided for @doh.
  ///
  /// In en, this message translates to:
  /// **'Encrypted DNS (DoH)'**
  String get doh;

  /// No description provided for @dohSub.
  ///
  /// In en, this message translates to:
  /// **'Name lookups go over HTTPS through the tunnel'**
  String get dohSub;

  /// No description provided for @domainStrategy.
  ///
  /// In en, this message translates to:
  /// **'Domain strategy'**
  String get domainStrategy;

  /// No description provided for @duplicate.
  ///
  /// In en, this message translates to:
  /// **'Duplicate'**
  String get duplicate;

  /// No description provided for @editProfile.
  ///
  /// In en, this message translates to:
  /// **'Edit config'**
  String get editProfile;

  /// No description provided for @enableUdp.
  ///
  /// In en, this message translates to:
  /// **'UDP relay'**
  String get enableUdp;

  /// No description provided for @fakeDns.
  ///
  /// In en, this message translates to:
  /// **'FakeDNS'**
  String get fakeDns;

  /// No description provided for @fieldAddress.
  ///
  /// In en, this message translates to:
  /// **'Address'**
  String get fieldAddress;

  /// No description provided for @fieldCongestion.
  ///
  /// In en, this message translates to:
  /// **'Congestion control'**
  String get fieldCongestion;

  /// No description provided for @fieldDownMbps.
  ///
  /// In en, this message translates to:
  /// **'Downlink (Mbps)'**
  String get fieldDownMbps;

  /// No description provided for @fieldHeaderType.
  ///
  /// In en, this message translates to:
  /// **'Header type'**
  String get fieldHeaderType;

  /// No description provided for @fieldKeepAlive.
  ///
  /// In en, this message translates to:
  /// **'Persistent keep-alive'**
  String get fieldKeepAlive;

  /// No description provided for @fieldLocalAddress.
  ///
  /// In en, this message translates to:
  /// **'Local address (e.g. 172.16.0.2/32)'**
  String get fieldLocalAddress;

  /// No description provided for @fieldMethod.
  ///
  /// In en, this message translates to:
  /// **'Encryption method'**
  String get fieldMethod;

  /// No description provided for @fieldMode.
  ///
  /// In en, this message translates to:
  /// **'Mode'**
  String get fieldMode;

  /// No description provided for @fieldName.
  ///
  /// In en, this message translates to:
  /// **'Name'**
  String get fieldName;

  /// No description provided for @fieldNetwork.
  ///
  /// In en, this message translates to:
  /// **'Transport'**
  String get fieldNetwork;

  /// No description provided for @fieldObfsPassword.
  ///
  /// In en, this message translates to:
  /// **'Obfs password'**
  String get fieldObfsPassword;

  /// No description provided for @fieldPassword.
  ///
  /// In en, this message translates to:
  /// **'Password'**
  String get fieldPassword;

  /// No description provided for @fieldPath.
  ///
  /// In en, this message translates to:
  /// **'Path'**
  String get fieldPath;

  /// No description provided for @fieldPeerPublicKey.
  ///
  /// In en, this message translates to:
  /// **'Peer public key'**
  String get fieldPeerPublicKey;

  /// No description provided for @fieldPlugin.
  ///
  /// In en, this message translates to:
  /// **'Plugin'**
  String get fieldPlugin;

  /// No description provided for @fieldPort.
  ///
  /// In en, this message translates to:
  /// **'Port'**
  String get fieldPort;

  /// No description provided for @fieldPreSharedKey.
  ///
  /// In en, this message translates to:
  /// **'Pre-shared key (optional)'**
  String get fieldPreSharedKey;

  /// No description provided for @fieldProtocol.
  ///
  /// In en, this message translates to:
  /// **'Protocol'**
  String get fieldProtocol;

  /// No description provided for @fieldPublicKey.
  ///
  /// In en, this message translates to:
  /// **'Public key (pbk)'**
  String get fieldPublicKey;

  /// No description provided for @fieldReserved.
  ///
  /// In en, this message translates to:
  /// **'Reserved (e.g. 0,0,0)'**
  String get fieldReserved;

  /// No description provided for @fieldSecretKey.
  ///
  /// In en, this message translates to:
  /// **'Private key'**
  String get fieldSecretKey;

  /// No description provided for @fieldSecurity.
  ///
  /// In en, this message translates to:
  /// **'Security'**
  String get fieldSecurity;

  /// No description provided for @fieldSeed.
  ///
  /// In en, this message translates to:
  /// **'Seed'**
  String get fieldSeed;

  /// No description provided for @fieldShortId.
  ///
  /// In en, this message translates to:
  /// **'Short ID (sid)'**
  String get fieldShortId;

  /// No description provided for @fieldUdpRelayMode.
  ///
  /// In en, this message translates to:
  /// **'UDP relay mode'**
  String get fieldUdpRelayMode;

  /// No description provided for @fieldUpMbps.
  ///
  /// In en, this message translates to:
  /// **'Uplink (Mbps)'**
  String get fieldUpMbps;

  /// No description provided for @filterAll.
  ///
  /// In en, this message translates to:
  /// **'All'**
  String get filterAll;

  /// No description provided for @fragment.
  ///
  /// In en, this message translates to:
  /// **'TLS fragmenting'**
  String get fragment;

  /// No description provided for @fragmentSub.
  ///
  /// In en, this message translates to:
  /// **'Splits the first TLS packet to slip past filters'**
  String get fragmentSub;

  /// No description provided for @generalSection.
  ///
  /// In en, this message translates to:
  /// **'General'**
  String get generalSection;

  /// No description provided for @httpPort.
  ///
  /// In en, this message translates to:
  /// **'Local HTTP port'**
  String get httpPort;

  /// No description provided for @importAction.
  ///
  /// In en, this message translates to:
  /// **'Import'**
  String get importAction;

  /// No description provided for @importedCount.
  ///
  /// In en, this message translates to:
  /// **'{count} configs added'**
  String importedCount(int count);

  /// No description provided for @ipv6Route.
  ///
  /// In en, this message translates to:
  /// **'IPv6 route'**
  String get ipv6Route;

  /// No description provided for @languageRow.
  ///
  /// In en, this message translates to:
  /// **'Language'**
  String get languageRow;

  /// No description provided for @licenseNote.
  ///
  /// In en, this message translates to:
  /// **'Open source under GPLv3; based on the Firefox VPN client by armanlife. The Xray engine is Xray-core (MPL-2.0) with a tun2socks bridge.'**
  String get licenseNote;

  /// No description provided for @linkCopied.
  ///
  /// In en, this message translates to:
  /// **'Link copied'**
  String get linkCopied;

  /// No description provided for @localDns.
  ///
  /// In en, this message translates to:
  /// **'Local DNS (for the VPN interface)'**
  String get localDns;

  /// No description provided for @looseGroup.
  ///
  /// In en, this message translates to:
  /// **'My configs'**
  String get looseGroup;

  /// No description provided for @modeMozilla.
  ///
  /// In en, this message translates to:
  /// **'Mozilla'**
  String get modeMozilla;

  /// No description provided for @modeV2ray.
  ///
  /// In en, this message translates to:
  /// **'V2Ray'**
  String get modeV2ray;

  /// No description provided for @msUnit.
  ///
  /// In en, this message translates to:
  /// **'ms'**
  String get msUnit;

  /// No description provided for @mux.
  ///
  /// In en, this message translates to:
  /// **'Mux'**
  String get mux;

  /// No description provided for @muxSub.
  ///
  /// In en, this message translates to:
  /// **'Multiplexes VLESS, VMess, Trojan and Shadowsocks connections over one tunnel'**
  String get muxSub;

  /// No description provided for @navSubscriptions.
  ///
  /// In en, this message translates to:
  /// **'Subscriptions'**
  String get navSubscriptions;

  /// No description provided for @noAccountYet.
  ///
  /// In en, this message translates to:
  /// **'No account yet — add one to connect'**
  String get noAccountYet;

  /// No description provided for @noAccountsYet.
  ///
  /// In en, this message translates to:
  /// **'No accounts yet'**
  String get noAccountsYet;

  /// No description provided for @noProfileSelected.
  ///
  /// In en, this message translates to:
  /// **'Choose a config first'**
  String get noProfileSelected;

  /// No description provided for @noProfilesYet.
  ///
  /// In en, this message translates to:
  /// **'No configs yet. Paste links, scan a QR code or add a subscription.'**
  String get noProfilesYet;

  /// No description provided for @noServersFound.
  ///
  /// In en, this message translates to:
  /// **'No servers found'**
  String get noServersFound;

  /// No description provided for @noSubscriptionsYet.
  ///
  /// In en, this message translates to:
  /// **'No subscriptions yet'**
  String get noSubscriptionsYet;

  /// No description provided for @noUsageInfo.
  ///
  /// In en, this message translates to:
  /// **'No usage reported by this subscription'**
  String get noUsageInfo;

  /// No description provided for @nothingImported.
  ///
  /// In en, this message translates to:
  /// **'Nothing could be imported'**
  String get nothingImported;

  /// No description provided for @optimalChip.
  ///
  /// In en, this message translates to:
  /// **'Optimal'**
  String get optimalChip;

  /// No description provided for @pasteHint.
  ///
  /// In en, this message translates to:
  /// **'One or more share links (vless, vmess, trojan, ss, wireguard, hysteria2, tuic), a subscription link (https://…), or a whole subscription body.'**
  String get pasteHint;

  /// No description provided for @perAppProxy.
  ///
  /// In en, this message translates to:
  /// **'Per-app routing'**
  String get perAppProxy;

  /// No description provided for @pingLabel.
  ///
  /// In en, this message translates to:
  /// **'Ping'**
  String get pingLabel;

  /// No description provided for @manualConfigsGroup.
  ///
  /// In en, this message translates to:
  /// **'Manual configs'**
  String get manualConfigsGroup;

  /// No description provided for @bestPingResult.
  ///
  /// In en, this message translates to:
  /// **'Best: {name} · {ms} ms'**
  String bestPingResult(String name, int ms);

  /// No description provided for @lastPingLabel.
  ///
  /// In en, this message translates to:
  /// **'Last ping: {when}'**
  String lastPingLabel(String when);

  /// No description provided for @notTestedYet.
  ///
  /// In en, this message translates to:
  /// **'Not tested yet'**
  String get notTestedYet;

  /// No description provided for @tabSummary.
  ///
  /// In en, this message translates to:
  /// **'{subs} subscriptions · {servers} servers'**
  String tabSummary(int subs, int servers);

  /// No description provided for @presetBypassIran.
  ///
  /// In en, this message translates to:
  /// **'Bypass Iran'**
  String get presetBypassIran;

  /// No description provided for @presetBypassLan.
  ///
  /// In en, this message translates to:
  /// **'Bypass LAN'**
  String get presetBypassLan;

  /// No description provided for @presetDirectAll.
  ///
  /// In en, this message translates to:
  /// **'All direct'**
  String get presetDirectAll;

  /// No description provided for @presetGlobal.
  ///
  /// In en, this message translates to:
  /// **'Global'**
  String get presetGlobal;

  /// No description provided for @profilesCount.
  ///
  /// In en, this message translates to:
  /// **'{count} configs'**
  String profilesCount(String count);

  /// No description provided for @proxyDomains.
  ///
  /// In en, this message translates to:
  /// **'Proxied domains'**
  String get proxyDomains;

  /// No description provided for @recommendedServer.
  ///
  /// In en, this message translates to:
  /// **'Recommended server'**
  String get recommendedServer;

  /// No description provided for @recommendedServerSub.
  ///
  /// In en, this message translates to:
  /// **'Recommended • lowest ping'**
  String get recommendedServerSub;

  /// No description provided for @remainingGb.
  ///
  /// In en, this message translates to:
  /// **'{gb} GB remaining'**
  String remainingGb(String gb);

  /// No description provided for @remainingOf.
  ///
  /// In en, this message translates to:
  /// **'{remaining} GB remaining of {total} GB'**
  String remainingOf(String remaining, String total);

  /// No description provided for @remoteDns.
  ///
  /// In en, this message translates to:
  /// **'Remote DNS'**
  String get remoteDns;

  /// No description provided for @removeAccount.
  ///
  /// In en, this message translates to:
  /// **'Remove account'**
  String get removeAccount;

  /// No description provided for @restoreData.
  ///
  /// In en, this message translates to:
  /// **'Restore V2Ray data'**
  String get restoreData;

  /// No description provided for @restoreFailed.
  ///
  /// In en, this message translates to:
  /// **'That backup could not be restored'**
  String get restoreFailed;

  /// No description provided for @restoreOk.
  ///
  /// In en, this message translates to:
  /// **'Data restored'**
  String get restoreOk;

  /// No description provided for @routingPreset.
  ///
  /// In en, this message translates to:
  /// **'Routing preset'**
  String get routingPreset;

  /// No description provided for @saveAction.
  ///
  /// In en, this message translates to:
  /// **'Save'**
  String get saveAction;

  /// No description provided for @savedNote.
  ///
  /// In en, this message translates to:
  /// **'Saved — applies to the next connection'**
  String get savedNote;

  /// No description provided for @searchConfig.
  ///
  /// In en, this message translates to:
  /// **'Search configs...'**
  String get searchConfig;

  /// No description provided for @searchCountry.
  ///
  /// In en, this message translates to:
  /// **'Search country...'**
  String get searchCountry;

  /// No description provided for @sectionBasic.
  ///
  /// In en, this message translates to:
  /// **'Server'**
  String get sectionBasic;

  /// No description provided for @sectionSecurity.
  ///
  /// In en, this message translates to:
  /// **'Security'**
  String get sectionSecurity;

  /// No description provided for @sectionTransport.
  ///
  /// In en, this message translates to:
  /// **'Transport'**
  String get sectionTransport;

  /// No description provided for @secureConnection.
  ///
  /// In en, this message translates to:
  /// **'Secure connection established'**
  String get secureConnection;

  /// No description provided for @shareQr.
  ///
  /// In en, this message translates to:
  /// **'Show QR code'**
  String get shareQr;

  /// No description provided for @shareQrHint.
  ///
  /// In en, this message translates to:
  /// **'Scan this code in another app to import the config'**
  String get shareQrHint;

  /// No description provided for @signInNeeded.
  ///
  /// In en, this message translates to:
  /// **'Sign-in needed'**
  String get signInNeeded;

  /// No description provided for @smartPick.
  ///
  /// In en, this message translates to:
  /// **'Smart pick • fastest server'**
  String get smartPick;

  /// No description provided for @smartPickSub.
  ///
  /// In en, this message translates to:
  /// **'The core measures and picks the best exit'**
  String get smartPickSub;

  /// No description provided for @smartRouting.
  ///
  /// In en, this message translates to:
  /// **'Smart routing'**
  String get smartRouting;

  /// No description provided for @smartRoutingSub.
  ///
  /// In en, this message translates to:
  /// **'Regional sites go direct; when on, it saves quota'**
  String get smartRoutingSub;

  /// No description provided for @smartIranTitle.
  ///
  /// In en, this message translates to:
  /// **'Smart Iran Routing'**
  String get smartIranTitle;

  /// No description provided for @smartIranSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Iranian apps and sites go direct on covered methods'**
  String get smartIranSubtitle;

  /// No description provided for @smartIranExplain.
  ///
  /// In en, this message translates to:
  /// **'Coverage depends on the connection method. On V2Ray (including RegionHop, DNSTT and OLCRTC transports): (1) Iranian apps such as banks, Snapp, Divar, Bale and Rubika stay entirely outside the VPN; (2) Iran\'s IP ranges leave the tunnel; and (3) .ir domains and tens of thousands of other Iranian sites open directly. On the L3 bridge (only when the L3 bridge setting is on, for WireGuard/Tailscale profiles): (1) plus .ir domains only — no Iran IP ranges and no wider site list. On Mozilla, WARP and MASQUE, only (1) applies. Lantern, OpenVPN, Psiphon, URnetwork and standalone WireGuard are not covered. Applies from the next connect after you turn it on.'**
  String get smartIranExplain;

  /// No description provided for @smartIranLists.
  ///
  /// In en, this message translates to:
  /// **'Lists'**
  String get smartIranLists;

  /// No description provided for @smartIranIpRanges.
  ///
  /// In en, this message translates to:
  /// **'Iran\'s IP ranges (V2Ray only)'**
  String get smartIranIpRanges;

  /// No description provided for @smartIranDomains.
  ///
  /// In en, this message translates to:
  /// **'Iranian domains'**
  String get smartIranDomains;

  /// No description provided for @smartIranDomainsValue.
  ///
  /// In en, this message translates to:
  /// **'V2Ray: all .ir + ~57,000 sites · bridge: .ir only'**
  String get smartIranDomainsValue;

  /// No description provided for @smartIranListsNote.
  ///
  /// In en, this message translates to:
  /// **'Source: Chocolate4U/Iran-v2ray-rules, rebuilt daily. This build ships the lists from the build day; automatic refresh comes in a later build.'**
  String get smartIranListsNote;

  /// No description provided for @smartIranAppsOutside.
  ///
  /// In en, this message translates to:
  /// **'Apps that stay outside on covered methods'**
  String get smartIranAppsOutside;

  /// No description provided for @smartIranNoIranianApp.
  ///
  /// In en, this message translates to:
  /// **'No Iranian app found'**
  String get smartIranNoIranianApp;

  /// No description provided for @smartIranShowAll.
  ///
  /// In en, this message translates to:
  /// **'Show every app to add'**
  String get smartIranShowAll;

  /// No description provided for @smartIranIranianOnly.
  ///
  /// In en, this message translates to:
  /// **'Iranian apps only'**
  String get smartIranIranianOnly;

  /// No description provided for @smartIranSuggested.
  ///
  /// In en, this message translates to:
  /// **'Suggested'**
  String get smartIranSuggested;

  /// No description provided for @smartIranAppsNote.
  ///
  /// In en, this message translates to:
  /// **'On covered methods, Iranian apps are found automatically; you can switch any off or add another.'**
  String get smartIranAppsNote;

  /// No description provided for @smartIranNoApps.
  ///
  /// In en, this message translates to:
  /// **'Could not list installed apps.'**
  String get smartIranNoApps;

  /// No description provided for @smartIranIpRangesValue.
  ///
  /// In en, this message translates to:
  /// **'IPv4: {ipv4} · IPv6: {ipv6}'**
  String smartIranIpRangesValue(String ipv4, String ipv6);

  /// No description provided for @smartIranOutsideCount.
  ///
  /// In en, this message translates to:
  /// **'{count} app(s) will stay outside the VPN on covered methods once this is active.'**
  String smartIranOutsideCount(String count);

  /// No description provided for @sniffing.
  ///
  /// In en, this message translates to:
  /// **'Sniffing'**
  String get sniffing;

  /// No description provided for @socksPort.
  ///
  /// In en, this message translates to:
  /// **'Local SOCKS port'**
  String get socksPort;

  /// No description provided for @sortByDelay.
  ///
  /// In en, this message translates to:
  /// **'Sort by delay'**
  String get sortByDelay;

  /// No description provided for @sortByName.
  ///
  /// In en, this message translates to:
  /// **'Sort by name'**
  String get sortByName;

  /// No description provided for @speedTest.
  ///
  /// In en, this message translates to:
  /// **'Speed test'**
  String get speedTest;

  /// No description provided for @startFailed.
  ///
  /// In en, this message translates to:
  /// **'The tunnel did not start — check the core logs'**
  String get startFailed;

  /// No description provided for @statusConnected.
  ///
  /// In en, this message translates to:
  /// **'Connected'**
  String get statusConnected;

  /// No description provided for @statusDisconnected.
  ///
  /// In en, this message translates to:
  /// **'Disconnected'**
  String get statusDisconnected;

  /// No description provided for @subAdded.
  ///
  /// In en, this message translates to:
  /// **'Subscription added'**
  String get subAdded;

  /// No description provided for @subAutoUpdate.
  ///
  /// In en, this message translates to:
  /// **'Auto-update'**
  String get subAutoUpdate;

  /// No description provided for @subNameHint.
  ///
  /// In en, this message translates to:
  /// **'Name (optional)'**
  String get subNameHint;

  /// No description provided for @subUsedOf.
  ///
  /// In en, this message translates to:
  /// **'{used} of {total} GB used'**
  String subUsedOf(String used, String total);

  /// No description provided for @subscriptionsTitle.
  ///
  /// In en, this message translates to:
  /// **'Subscriptions'**
  String get subscriptionsTitle;

  /// No description provided for @tagline.
  ///
  /// In en, this message translates to:
  /// **'Secure • Fast • Private'**
  String get tagline;

  /// No description provided for @tuicNote.
  ///
  /// In en, this message translates to:
  /// **'TUIC is saved and can be shared, but the Xray core has no TUIC outbound, so it cannot connect yet.'**
  String get tuicNote;

  /// No description provided for @unsupportedProtocol.
  ///
  /// In en, this message translates to:
  /// **'Core does not support this protocol'**
  String get unsupportedProtocol;

  /// No description provided for @updateAll.
  ///
  /// In en, this message translates to:
  /// **'Update all'**
  String get updateAll;

  /// No description provided for @updateOnLaunch.
  ///
  /// In en, this message translates to:
  /// **'Update on launch when stale'**
  String get updateOnLaunch;

  /// No description provided for @usedPercent.
  ///
  /// In en, this message translates to:
  /// **'{percent}٪ used'**
  String usedPercent(String percent);

  /// No description provided for @versionRow.
  ///
  /// In en, this message translates to:
  /// **'Version'**
  String get versionRow;

  /// No description provided for @working.
  ///
  /// In en, this message translates to:
  /// **'Working…'**
  String get working;

  /// No description provided for @subUpdateFailed.
  ///
  /// In en, this message translates to:
  /// **'Update failed'**
  String get subUpdateFailed;

  /// No description provided for @updateSubscriptions.
  ///
  /// In en, this message translates to:
  /// **'Update subscriptions'**
  String get updateSubscriptions;

  /// No description provided for @updateThisSubscription.
  ///
  /// In en, this message translates to:
  /// **'Update this subscription'**
  String get updateThisSubscription;

  /// No description provided for @manageSubscriptions.
  ///
  /// In en, this message translates to:
  /// **'Manage subscriptions'**
  String get manageSubscriptions;

  /// No description provided for @subNotUpdatedYet.
  ///
  /// In en, this message translates to:
  /// **'Not updated yet'**
  String get subNotUpdatedYet;

  /// No description provided for @subUpdateFailedAttempts.
  ///
  /// In en, this message translates to:
  /// **'{count, plural, =1{Update failed (1 attempt)} other{Update failed ({count} attempts)}}'**
  String subUpdateFailedAttempts(int count);

  /// No description provided for @infoRow.
  ///
  /// In en, this message translates to:
  /// **'Info'**
  String get infoRow;

  /// No description provided for @connectAction.
  ///
  /// In en, this message translates to:
  /// **'Connect'**
  String get connectAction;

  /// No description provided for @disconnectAction.
  ///
  /// In en, this message translates to:
  /// **'Disconnect'**
  String get disconnectAction;

  /// No description provided for @resetStats.
  ///
  /// In en, this message translates to:
  /// **'Reset statistics'**
  String get resetStats;

  /// No description provided for @mapHome.
  ///
  /// In en, this message translates to:
  /// **'Home'**
  String get mapHome;

  /// No description provided for @modePsiphon.
  ///
  /// In en, this message translates to:
  /// **'Psiphon'**
  String get modePsiphon;

  /// No description provided for @psiphonRegionAuto.
  ///
  /// In en, this message translates to:
  /// **'Automatic'**
  String get psiphonRegionAuto;

  /// No description provided for @psiphonExitRegion.
  ///
  /// In en, this message translates to:
  /// **'Exit region'**
  String get psiphonExitRegion;

  /// No description provided for @psiphonLocalProxies.
  ///
  /// In en, this message translates to:
  /// **'Local proxies'**
  String get psiphonLocalProxies;

  /// No description provided for @psiphonVpnMode.
  ///
  /// In en, this message translates to:
  /// **'VPN'**
  String get psiphonVpnMode;

  /// No description provided for @psiphonProxyOnly.
  ///
  /// In en, this message translates to:
  /// **'Proxy only'**
  String get psiphonProxyOnly;

  /// No description provided for @psiphonConnectionMode.
  ///
  /// In en, this message translates to:
  /// **'Connection mode'**
  String get psiphonConnectionMode;

  /// No description provided for @psiphonNextConnectHint.
  ///
  /// In en, this message translates to:
  /// **'Changes apply the next time you connect.'**
  String get psiphonNextConnectHint;

  /// No description provided for @psiphonUpstreamProxy.
  ///
  /// In en, this message translates to:
  /// **'Upstream proxy'**
  String get psiphonUpstreamProxy;

  /// No description provided for @psiphonUpstreamHint.
  ///
  /// In en, this message translates to:
  /// **'Psiphon connects through this proxy first (optional). A URL like http://user:pass@host:port or socks5://host:port.'**
  String get psiphonUpstreamHint;

  /// No description provided for @psiphonTransports.
  ///
  /// In en, this message translates to:
  /// **'Transports'**
  String get psiphonTransports;

  /// No description provided for @psiphonTransportsAuto.
  ///
  /// In en, this message translates to:
  /// **'Automatic'**
  String get psiphonTransportsAuto;

  /// No description provided for @psiphonNoAccount.
  ///
  /// In en, this message translates to:
  /// **'No account needed — Psiphon is free and anonymous.'**
  String get psiphonNoAccount;

  /// No description provided for @psiphonLogs.
  ///
  /// In en, this message translates to:
  /// **'Psiphon logs'**
  String get psiphonLogs;

  /// No description provided for @modeLantern.
  ///
  /// In en, this message translates to:
  /// **'Lantern'**
  String get modeLantern;

  /// No description provided for @lanternAutoFree.
  ///
  /// In en, this message translates to:
  /// **'Automatic (Free)'**
  String get lanternAutoFree;

  /// No description provided for @lanternFreeHint.
  ///
  /// In en, this message translates to:
  /// **'The free plan picks the server automatically — there is no server choice on the free plan.'**
  String get lanternFreeHint;

  /// No description provided for @lanternNoAccount.
  ///
  /// In en, this message translates to:
  /// **'No account needed — Lantern\'s free plan works without sign-up.'**
  String get lanternNoAccount;

  /// No description provided for @lanternLogs.
  ///
  /// In en, this message translates to:
  /// **'Lantern logs'**
  String get lanternLogs;

  /// No description provided for @lanternServer.
  ///
  /// In en, this message translates to:
  /// **'Server'**
  String get lanternServer;

  /// No description provided for @lanternDataCap.
  ///
  /// In en, this message translates to:
  /// **'Free data'**
  String get lanternDataCap;

  /// No description provided for @lanternLocalProxy.
  ///
  /// In en, this message translates to:
  /// **'Local proxy'**
  String get lanternLocalProxy;

  /// No description provided for @modeWarp.
  ///
  /// In en, this message translates to:
  /// **'WARP+'**
  String get modeWarp;

  /// No description provided for @emberBuiltBy.
  ///
  /// In en, this message translates to:
  /// **'Built by Ralysnd'**
  String get emberBuiltBy;

  /// No description provided for @emberCheck.
  ///
  /// In en, this message translates to:
  /// **'Check'**
  String get emberCheck;

  /// No description provided for @emberInfoCheckUpdates.
  ///
  /// In en, this message translates to:
  /// **'Check for updates'**
  String get emberInfoCheckUpdates;

  /// No description provided for @emberInfoLatestBuild.
  ///
  /// In en, this message translates to:
  /// **'You are on the latest build'**
  String get emberInfoLatestBuild;

  /// No description provided for @emberInfoLicenses.
  ///
  /// In en, this message translates to:
  /// **'Open Source Licenses'**
  String get emberInfoLicenses;

  /// No description provided for @emberInfoSourceGithub.
  ///
  /// In en, this message translates to:
  /// **'Source on GitHub — {githubRepo}'**
  String emberInfoSourceGithub(String githubRepo);

  /// No description provided for @emberInfoUpdateAvailable.
  ///
  /// In en, this message translates to:
  /// **'Build {latDigits} is available'**
  String emberInfoUpdateAvailable(String latDigits);

  /// No description provided for @emberInfoVersionBuild.
  ///
  /// In en, this message translates to:
  /// **'{versionRow} {latDigits} • Build {latDigits2}'**
  String emberInfoVersionBuild(
    String versionRow,
    String latDigits,
    String latDigits2,
  );

  /// No description provided for @emberView.
  ///
  /// In en, this message translates to:
  /// **'View'**
  String get emberView;

  /// No description provided for @emberHome100.
  ///
  /// In en, this message translates to:
  /// **'{value} · {latDigits}/100'**
  String emberHome100(String value, String latDigits);

  /// No description provided for @emberHomeAConnectionFailedRun.
  ///
  /// In en, this message translates to:
  /// **'A connection failed. Run the DPI Strategy Lab to test which strategy carries traffic on this network.'**
  String get emberHomeAConnectionFailedRun;

  /// No description provided for @emberHomeAmneziawgHandshakeSAgo.
  ///
  /// In en, this message translates to:
  /// **'AmneziaWG · handshake {latDigits}s ago'**
  String emberHomeAmneziawgHandshakeSAgo(String latDigits);

  /// No description provided for @emberHomeAmneziawgWaitingForHandshake.
  ///
  /// In en, this message translates to:
  /// **'AmneziaWG · waiting for handshake…'**
  String get emberHomeAmneziawgWaitingForHandshake;

  /// No description provided for @emberHomeCheckAgain.
  ///
  /// In en, this message translates to:
  /// **'Check again'**
  String get emberHomeCheckAgain;

  /// No description provided for @emberHomeCheckExitIpQuality.
  ///
  /// In en, this message translates to:
  /// **'Check exit-IP quality'**
  String get emberHomeCheckExitIpQuality;

  /// No description provided for @emberHomeChecksTheSelectedServer.
  ///
  /// In en, this message translates to:
  /// **'Checks the selected server stage by stage and says what it finds, in plain language.'**
  String get emberHomeChecksTheSelectedServer;

  /// No description provided for @emberHomeCloudflareRefusedTheSaved.
  ///
  /// In en, this message translates to:
  /// **'Cloudflare refused the saved WARP identity.'**
  String get emberHomeCloudflareRefusedTheSaved;

  /// No description provided for @emberHomeConnect.
  ///
  /// In en, this message translates to:
  /// **'CONNECT'**
  String get emberHomeConnect;

  /// No description provided for @emberHomeConnected.
  ///
  /// In en, this message translates to:
  /// **'Connected'**
  String get emberHomeConnected;

  /// No description provided for @emberHomeConnectedTheRunningConfig.
  ///
  /// In en, this message translates to:
  /// **'Connected — the running config is not in the list'**
  String get emberHomeConnectedTheRunningConfig;

  /// No description provided for @emberHomeConnectedThisSessionRuns.
  ///
  /// In en, this message translates to:
  /// **'Connected — this session runs over WARP.'**
  String get emberHomeConnectedThisSessionRuns;

  /// No description provided for @emberHomeConnecting.
  ///
  /// In en, this message translates to:
  /// **'CONNECTING'**
  String get emberHomeConnecting;

  /// No description provided for @emberHomeConnectionCheck.
  ///
  /// In en, this message translates to:
  /// **'Connection check'**
  String get emberHomeConnectionCheck;

  /// No description provided for @emberHomeCoreRestartedThisSession.
  ///
  /// In en, this message translates to:
  /// **'Core restarted {latDigits}× this session'**
  String emberHomeCoreRestartedThisSession(String latDigits);

  /// No description provided for @emberHomeCouldNotCheckThe.
  ///
  /// In en, this message translates to:
  /// **'Could not check the exit IP — the lookup service did not answer.'**
  String get emberHomeCouldNotCheckThe;

  /// No description provided for @emberHomeDatacenterIp.
  ///
  /// In en, this message translates to:
  /// **'Datacenter IP'**
  String get emberHomeDatacenterIp;

  /// No description provided for @emberHomeDelayMs.
  ///
  /// In en, this message translates to:
  /// **'Delay {latDigits} ms'**
  String emberHomeDelayMs(String latDigits);

  /// No description provided for @emberHomeDisconnected.
  ///
  /// In en, this message translates to:
  /// **'Disconnected'**
  String get emberHomeDisconnected;

  /// No description provided for @emberHomeDnsttSettings.
  ///
  /// In en, this message translates to:
  /// **'DNSTT settings'**
  String get emberHomeDnsttSettings;

  /// No description provided for @emberHomeEmberwarp.
  ///
  /// In en, this message translates to:
  /// **'EmberWarp'**
  String get emberHomeEmberwarp;

  /// No description provided for @emberHomeExitAnswering.
  ///
  /// In en, this message translates to:
  /// **'Exit answering'**
  String get emberHomeExitAnswering;

  /// No description provided for @emberHomeExitLeg.
  ///
  /// In en, this message translates to:
  /// **'Exit leg'**
  String get emberHomeExitLeg;

  /// No description provided for @emberHomeExitNotVerifiedYet.
  ///
  /// In en, this message translates to:
  /// **'Exit not verified yet'**
  String get emberHomeExitNotVerifiedYet;

  /// No description provided for @emberHomeFailed.
  ///
  /// In en, this message translates to:
  /// **'{pingLabel}: Failed'**
  String emberHomeFailed(String pingLabel);

  /// No description provided for @emberHomeGbLeft.
  ///
  /// In en, this message translates to:
  /// **'{fmtGigabytes} / {fmtGigabytes2} GB LEFT'**
  String emberHomeGbLeft(String fmtGigabytes, String fmtGigabytes2);

  /// No description provided for @emberHomeKnownProxy.
  ///
  /// In en, this message translates to:
  /// **'Known proxy'**
  String get emberHomeKnownProxy;

  /// No description provided for @emberHomeLastDelayTestFailed.
  ///
  /// In en, this message translates to:
  /// **'Last delay test failed'**
  String get emberHomeLastDelayTestFailed;

  /// No description provided for @emberHomeLastSessionEnded.
  ///
  /// In en, this message translates to:
  /// **'Last session ended: {lastTeardownReason}'**
  String emberHomeLastSessionEnded(String lastTeardownReason);

  /// No description provided for @emberHomeLeakWarning.
  ///
  /// In en, this message translates to:
  /// **'Leak warning: {leakWarning}'**
  String emberHomeLeakWarning(String leakWarning);

  /// No description provided for @emberHomeL3BridgeTo.
  ///
  /// In en, this message translates to:
  /// **'L3 bridge → {kind}'**
  String emberHomeL3BridgeTo(String kind);

  /// No description provided for @emberHomeMobileNetwork.
  ///
  /// In en, this message translates to:
  /// **'Mobile network'**
  String get emberHomeMobileNetwork;

  /// No description provided for @emberHomeMozillaIsNotAnswering.
  ///
  /// In en, this message translates to:
  /// **'Mozilla is not answering'**
  String get emberHomeMozillaIsNotAnswering;

  /// No description provided for @emberHomeMozillaNeedsAnAccount.
  ///
  /// In en, this message translates to:
  /// **'Mozilla needs an account'**
  String get emberHomeMozillaNeedsAnAccount;

  /// No description provided for @emberHomeMs.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} MS'**
  String emberHomeMs(String latDigits);

  /// No description provided for @emberHomeNoWarpIdentityYet.
  ///
  /// In en, this message translates to:
  /// **'No WARP identity yet — the first connect registers one (free and anonymous).'**
  String get emberHomeNoWarpIdentityYet;

  /// No description provided for @emberHomeNotDelayTestedYet.
  ///
  /// In en, this message translates to:
  /// **'Not delay-tested yet'**
  String get emberHomeNotDelayTestedYet;

  /// No description provided for @emberHomeOlcrtcSettings.
  ///
  /// In en, this message translates to:
  /// **'OLCRTC settings'**
  String get emberHomeOlcrtcSettings;

  /// No description provided for @emberHomeOpenAccount.
  ///
  /// In en, this message translates to:
  /// **'Open Account'**
  String get emberHomeOpenAccount;

  /// No description provided for @emberHomePing.
  ///
  /// In en, this message translates to:
  /// **'PING'**
  String get emberHomePing;

  /// No description provided for @emberHomePluginNotApplied.
  ///
  /// In en, this message translates to:
  /// **'Plugin not applied'**
  String get emberHomePluginNotApplied;

  /// No description provided for @emberHomeProvingTraffic.
  ///
  /// In en, this message translates to:
  /// **'Proving traffic'**
  String get emberHomeProvingTraffic;

  /// No description provided for @emberHomeRenewWarpKey.
  ///
  /// In en, this message translates to:
  /// **'Renew WARP Key'**
  String get emberHomeRenewWarpKey;

  /// No description provided for @emberHomeRunCheck.
  ///
  /// In en, this message translates to:
  /// **'Run check'**
  String get emberHomeRunCheck;

  /// No description provided for @emberHomeSession.
  ///
  /// In en, this message translates to:
  /// **'SESSION'**
  String get emberHomeSession;

  /// No description provided for @emberHomeSession2.
  ///
  /// In en, this message translates to:
  /// **'Session'**
  String get emberHomeSession2;

  /// No description provided for @emberHomeSignInWithA.
  ///
  /// In en, this message translates to:
  /// **'Sign in with a Firefox account in Account to use Mozilla. If Mozilla is blocked in this region, tap Prepare now in Account to fetch its pass through another engine first — the tunnel itself then connects directly.'**
  String get emberHomeSignInWithA;

  /// No description provided for @emberHomeStartingMozilla.
  ///
  /// In en, this message translates to:
  /// **'Starting Mozilla…'**
  String get emberHomeStartingMozilla;

  /// No description provided for @emberHomeSubscription.
  ///
  /// In en, this message translates to:
  /// **'SUBSCRIPTION · {value}'**
  String emberHomeSubscription(String value);

  /// No description provided for @emberHomeTheConnectionToFailed.
  ///
  /// In en, this message translates to:
  /// **'The connection to {value} failed. Run the DPI Strategy Lab to test which strategy carries traffic on this network.'**
  String emberHomeTheConnectionToFailed(String value);

  /// No description provided for @emberHomeTheEmberwarpSessionCould.
  ///
  /// In en, this message translates to:
  /// **'The EmberWarp session could not start.'**
  String get emberHomeTheEmberwarpSessionCould;

  /// No description provided for @emberHomeTheMozillaCoreIs.
  ///
  /// In en, this message translates to:
  /// **'The Mozilla core is still loading.'**
  String get emberHomeTheMozillaCoreIs;

  /// No description provided for @emberHomeTheMozillaCoreStopped.
  ///
  /// In en, this message translates to:
  /// **'The Mozilla core stopped responding. Retry, or pick another engine above.'**
  String get emberHomeTheMozillaCoreStopped;

  /// No description provided for @emberHomeTheSavedIdentityIs.
  ///
  /// In en, this message translates to:
  /// **'The saved identity is dead. Renewing registers a fresh one — nothing else changes.'**
  String get emberHomeTheSavedIdentityIs;

  /// No description provided for @emberHomeThisSessionIsRunning.
  ///
  /// In en, this message translates to:
  /// **'This session is running over {value}.'**
  String emberHomeThisSessionIsRunning(String value);

  /// No description provided for @emberHomeThisSessionLeavesThrough.
  ///
  /// In en, this message translates to:
  /// **'This session leaves through EmberWarp after the proxy — sites see a WARP exit.'**
  String get emberHomeThisSessionLeavesThrough;

  /// No description provided for @emberHomeTraffic.
  ///
  /// In en, this message translates to:
  /// **'TRAFFIC'**
  String get emberHomeTraffic;

  /// No description provided for @emberHomeTunnelUp.
  ///
  /// In en, this message translates to:
  /// **'Tunnel up'**
  String get emberHomeTunnelUp;

  /// No description provided for @emberHomeUnderlay.
  ///
  /// In en, this message translates to:
  /// **'Underlay'**
  String get emberHomeUnderlay;

  /// No description provided for @emberHomeV2raySelectedConfig.
  ///
  /// In en, this message translates to:
  /// **'V2RAY · SELECTED CONFIG'**
  String get emberHomeV2raySelectedConfig;

  /// No description provided for @emberHomeV2raySessionsConnectDirectly.
  ///
  /// In en, this message translates to:
  /// **'V2Ray sessions connect directly.'**
  String get emberHomeV2raySessionsConnectDirectly;

  /// No description provided for @emberHomeV2raySessionsLeaveThrough.
  ///
  /// In en, this message translates to:
  /// **'V2Ray sessions leave through the proxy itself.'**
  String get emberHomeV2raySessionsLeaveThrough;

  /// No description provided for @emberHomeV2raySessionsWillConnect.
  ///
  /// In en, this message translates to:
  /// **'V2Ray sessions will connect through a DNS tunnel (DNSTT) underneath — it needs your dnstt-server running at the other end.'**
  String get emberHomeV2raySessionsWillConnect;

  /// No description provided for @emberHomeV2raySessionsWillConnect2.
  ///
  /// In en, this message translates to:
  /// **'V2Ray sessions will connect through a Psiphon tunnel underneath.'**
  String get emberHomeV2raySessionsWillConnect2;

  /// No description provided for @emberHomeV2raySessionsWillConnect3.
  ///
  /// In en, this message translates to:
  /// **'V2Ray sessions will connect through a WebRTC video-call tunnel (OLCRTC) underneath — it needs your olcrtc server in the same call room at the other end.'**
  String get emberHomeV2raySessionsWillConnect3;

  /// No description provided for @emberHomeV2raySessionsWillConnect4.
  ///
  /// In en, this message translates to:
  /// **'V2Ray sessions will connect through the EmberWarp core underneath.'**
  String get emberHomeV2raySessionsWillConnect4;

  /// No description provided for @emberHomeV2raySessionsWillConnect5.
  ///
  /// In en, this message translates to:
  /// **'V2Ray sessions will connect through the proxy first, then leave through the EmberWarp core — extra security: the sites see a WARP exit, the proxy only sees WARP traffic.'**
  String get emberHomeV2raySessionsWillConnect5;

  /// No description provided for @emberHomeViaMieru.
  ///
  /// In en, this message translates to:
  /// **'via Mieru'**
  String get emberHomeViaMieru;

  /// No description provided for @emberHomeViaSingBox.
  ///
  /// In en, this message translates to:
  /// **'via sing-box'**
  String get emberHomeViaSingBox;

  /// No description provided for @emberHomeWalksTheLiveTunnel.
  ///
  /// In en, this message translates to:
  /// **'Walks the live tunnel stage by stage and says what it finds, in plain language.'**
  String get emberHomeWalksTheLiveTunnel;

  /// No description provided for @emberHomeWarpThroughCloudflareS.
  ///
  /// In en, this message translates to:
  /// **'WARP through Cloudflare’s MASQUE / WireGuard gateways.'**
  String get emberHomeWarpThroughCloudflareS;

  /// No description provided for @emberSettingsAConfigThatFails.
  ///
  /// In en, this message translates to:
  /// **'A config that fails 3 times on this network is badged and skipped by automatic picks until restored'**
  String get emberSettingsAConfigThatFails;

  /// No description provided for @emberSettingsAConnectStartsFrom.
  ///
  /// In en, this message translates to:
  /// **'A connect starts from the fastest tested member of the config\'s group instead of the tapped one; failover still walks the group if it fails. Off: the tapped config starts, as before.'**
  String get emberSettingsAConnectStartsFrom;

  /// No description provided for @emberSettingsADifferentBrowserFingerprint.
  ///
  /// In en, this message translates to:
  /// **'A different browser fingerprint (Chrome, Firefox, Safari, iOS) on each new connection, for configs that do not set their own'**
  String get emberSettingsADifferentBrowserFingerprint;

  /// No description provided for @emberSettingsAFailedSubscriptionFetch.
  ///
  /// In en, this message translates to:
  /// **'A failed subscription fetch retries over the other transport and explains the failure in plain words'**
  String get emberSettingsAFailedSubscriptionFetch;

  /// No description provided for @emberSettingsAFixedHttpProxy.
  ///
  /// In en, this message translates to:
  /// **'A fixed HTTP proxy on 127.0.0.1:{browserPort} while connected. Point your browser at it yourself — nothing is configured for you.'**
  String emberSettingsAFixedHttpProxy(String browserPort);

  /// No description provided for @emberSettingsANewRuleIn.
  ///
  /// In en, this message translates to:
  /// **'A new rule in the visual builder'**
  String get emberSettingsANewRuleIn;

  /// No description provided for @emberSettingsASingleDelayTest.
  ///
  /// In en, this message translates to:
  /// **'A single delay test also measures a second round while the test connection is still open, and the server list shows that warm value beside the cold one'**
  String get emberSettingsASingleDelayTest;

  /// No description provided for @emberSettingsAccountsHostedProxiesAnd.
  ///
  /// In en, this message translates to:
  /// **'Accounts, hosted proxies and balances'**
  String get emberSettingsAccountsHostedProxiesAnd;

  /// No description provided for @emberSettingsAddRule.
  ///
  /// In en, this message translates to:
  /// **'Add rule'**
  String get emberSettingsAddRule;

  /// No description provided for @emberSettingsAfterASubscriptionUpdate.
  ///
  /// In en, this message translates to:
  /// **'After a subscription update, its servers\' names are resolved right away and the answers kept, so a name that stops resolving is spotted at update time, not at connect time'**
  String get emberSettingsAfterASubscriptionUpdate;

  /// No description provided for @emberSettingsAllApps.
  ///
  /// In en, this message translates to:
  /// **'All apps'**
  String get emberSettingsAllApps;

  /// No description provided for @emberSettingsAllDnsPresets.
  ///
  /// In en, this message translates to:
  /// **'All DNS presets'**
  String get emberSettingsAllDnsPresets;

  /// No description provided for @emberSettingsAnyoneOnYourWi.
  ///
  /// In en, this message translates to:
  /// **'Anyone on your Wi-Fi can use the tunnel.'**
  String get emberSettingsAnyoneOnYourWi;

  /// No description provided for @emberSettingsAppLock.
  ///
  /// In en, this message translates to:
  /// **'App lock'**
  String get emberSettingsAppLock;

  /// No description provided for @emberSettingsAppUpdates.
  ///
  /// In en, this message translates to:
  /// **'App updates'**
  String get emberSettingsAppUpdates;

  /// No description provided for @emberSettingsAppliesAtNextConnect.
  ///
  /// In en, this message translates to:
  /// **'Applies at next connect.'**
  String get emberSettingsAppliesAtNextConnect;

  /// No description provided for @emberSettingsAppliesTheFragmentSplit.
  ///
  /// In en, this message translates to:
  /// **'Applies the fragment split inside the connection (FinalMask) instead of through a chained dialer — the newer core mechanism. Off: the chained dialer, as before.'**
  String get emberSettingsAppliesTheFragmentSplit;

  /// No description provided for @emberSettingsAppliesThePacketSize.
  ///
  /// In en, this message translates to:
  /// **'Applies the packet-size band a gecko config carries in its link (gecko min/max packet size) through the sing-box engine. Off: gecko configs connect without the size band, as before.'**
  String get emberSettingsAppliesThePacketSize;

  /// No description provided for @emberSettingsAppliesToVlessVmess.
  ///
  /// In en, this message translates to:
  /// **'{muxSub} Applies to VLESS, VMess, Trojan and Shadowsocks configs.'**
  String emberSettingsAppliesToVlessVmess(String muxSub);

  /// No description provided for @emberSettingsAppliesToWireguardLantern.
  ///
  /// In en, this message translates to:
  /// **'Applies to WireGuard, Lantern and Psiphon tunnels. The V2Ray core uses the remote DNS above.'**
  String get emberSettingsAppliesToWireguardLantern;

  /// No description provided for @emberSettingsAsIs.
  ///
  /// In en, this message translates to:
  /// **'As is'**
  String get emberSettingsAsIs;

  /// No description provided for @emberSettingsAssistantAllowChanges.
  ///
  /// In en, this message translates to:
  /// **'Assistant: allow changes'**
  String get emberSettingsAssistantAllowChanges;

  /// No description provided for @emberSettingsAssistantAllowChecks.
  ///
  /// In en, this message translates to:
  /// **'Assistant: allow checks'**
  String get emberSettingsAssistantAllowChecks;

  /// No description provided for @emberSettingsAssistantDiagnostics.
  ///
  /// In en, this message translates to:
  /// **'Assistant diagnostics'**
  String get emberSettingsAssistantDiagnostics;

  /// No description provided for @emberSettingsAttributeEachSessionS.
  ///
  /// In en, this message translates to:
  /// **'Attribute each session\'s battery drain to the engine that was connected (an estimate)'**
  String get emberSettingsAttributeEachSessionS;

  /// No description provided for @emberSettingsAutoFastestGroup.
  ///
  /// In en, this message translates to:
  /// **'Auto-fastest group'**
  String get emberSettingsAutoFastestGroup;

  /// No description provided for @emberSettingsAutoMtuDiscovery.
  ///
  /// In en, this message translates to:
  /// **'Auto MTU discovery'**
  String get emberSettingsAutoMtuDiscovery;

  /// No description provided for @emberSettingsAutomaticPicksPreferThe.
  ///
  /// In en, this message translates to:
  /// **'Automatic picks prefer the protocol shape this network answers, learned from past connects. Off: picks are protocol-blind, as before.'**
  String get emberSettingsAutomaticPicksPreferThe;

  /// No description provided for @emberSettingsAutomationDiagnostics.
  ///
  /// In en, this message translates to:
  /// **'Automation & diagnostics'**
  String get emberSettingsAutomationDiagnostics;

  /// No description provided for @emberSettingsBackupSavedToA.
  ///
  /// In en, this message translates to:
  /// **'Backup saved to a file'**
  String get emberSettingsBackupSavedToA;

  /// No description provided for @emberSettingsBalancerGroupsQuarantineMembers.
  ///
  /// In en, this message translates to:
  /// **'Balancer groups quarantine members that keep failing and promote reserves in their place. Off: groups are built exactly as before.'**
  String get emberSettingsBalancerGroupsQuarantineMembers;

  /// No description provided for @emberSettingsBatteryReport.
  ///
  /// In en, this message translates to:
  /// **'Battery report'**
  String get emberSettingsBatteryReport;

  /// No description provided for @emberSettingsBatteryUsageReport.
  ///
  /// In en, this message translates to:
  /// **'Battery usage report'**
  String get emberSettingsBatteryUsageReport;

  /// No description provided for @emberSettingsBeforeAV2rayConnect.
  ///
  /// In en, this message translates to:
  /// **'Before a V2Ray connect, warn about other VPN or filtering apps and VPN setups that can interfere with the tunnel. The warning never blocks the connect.'**
  String get emberSettingsBeforeAV2rayConnect;

  /// No description provided for @emberSettingsBetaNewestReleaseIncluding.
  ///
  /// In en, this message translates to:
  /// **'Beta — newest release, including pre-releases'**
  String get emberSettingsBetaNewestReleaseIncluding;

  /// No description provided for @emberSettingsBlockAdsTrackers.
  ///
  /// In en, this message translates to:
  /// **'Block ads & trackers'**
  String get emberSettingsBlockAdsTrackers;

  /// No description provided for @emberSettingsBlockAllTrafficWhile.
  ///
  /// In en, this message translates to:
  /// **'Block all traffic while the tunnel is down, including the auto-reconnect wait. Psiphon, Lantern and OpenVPN sessions are covered too (build 2125), URnetwork sessions since build 2156; Mozilla and AmneziaWG are not.'**
  String get emberSettingsBlockAllTrafficWhile;

  /// No description provided for @emberSettingsBlockAllTrafficWhile2.
  ///
  /// In en, this message translates to:
  /// **'Block all traffic while the tunnel is down, including the auto-reconnect wait.'**
  String get emberSettingsBlockAllTrafficWhile2;

  /// No description provided for @emberSettingsBlockQuicAllUdp.
  ///
  /// In en, this message translates to:
  /// **'Block QUIC (all UDP/443)'**
  String get emberSettingsBlockQuicAllUdp;

  /// No description provided for @emberSettingsBrowserPort.
  ///
  /// In en, this message translates to:
  /// **'Browser port'**
  String get emberSettingsBrowserPort;

  /// No description provided for @emberSettingsBrowserSignInFallback.
  ///
  /// In en, this message translates to:
  /// **'Browser sign-in fallback'**
  String get emberSettingsBrowserSignInFallback;

  /// No description provided for @emberSettingsBuildATwoHop.
  ///
  /// In en, this message translates to:
  /// **'Build a two-hop route: an underlay engine under one of your configs'**
  String get emberSettingsBuildATwoHop;

  /// No description provided for @emberSettingsBuildRoutingRulesAs.
  ///
  /// In en, this message translates to:
  /// **'Build routing rules as condition cards instead of raw lists'**
  String get emberSettingsBuildRoutingRulesAs;

  /// No description provided for @emberSettingsByedpiDesyncHop.
  ///
  /// In en, this message translates to:
  /// **'ByeDPI desync hop'**
  String get emberSettingsByedpiDesyncHop;

  /// No description provided for @emberSettingsBypassChina.
  ///
  /// In en, this message translates to:
  /// **'Bypass China'**
  String get emberSettingsBypassChina;

  /// No description provided for @emberSettingsBypassIran.
  ///
  /// In en, this message translates to:
  /// **'Bypass Iran'**
  String get emberSettingsBypassIran;

  /// No description provided for @emberSettingsBypassLan.
  ///
  /// In en, this message translates to:
  /// **'Bypass LAN'**
  String get emberSettingsBypassLan;

  /// No description provided for @emberSettingsCamouflageIcon.
  ///
  /// In en, this message translates to:
  /// **'Camouflage icon'**
  String get emberSettingsCamouflageIcon;

  /// No description provided for @emberSettingsCancel.
  ///
  /// In en, this message translates to:
  /// **'CANCEL'**
  String get emberSettingsCancel;

  /// No description provided for @emberSettingsCancelDownload.
  ///
  /// In en, this message translates to:
  /// **'Cancel download'**
  String get emberSettingsCancelDownload;

  /// No description provided for @emberSettingsChangesCouldNotBe.
  ///
  /// In en, this message translates to:
  /// **'Changes could not be saved to disk'**
  String get emberSettingsChangesCouldNotBe;

  /// No description provided for @emberSettingsCheckTheseLines.
  ///
  /// In en, this message translates to:
  /// **'Check these lines: {value}'**
  String emberSettingsCheckTheseLines(String value);

  /// No description provided for @emberSettingsCheckingGithub.
  ///
  /// In en, this message translates to:
  /// **'Checking GitHub…'**
  String get emberSettingsCheckingGithub;

  /// No description provided for @emberSettingsClear.
  ///
  /// In en, this message translates to:
  /// **'Clear'**
  String get emberSettingsClear;

  /// No description provided for @emberSettingsConcurrentStreamsPerConnection.
  ///
  /// In en, this message translates to:
  /// **'Concurrent streams per connection'**
  String get emberSettingsConcurrentStreamsPerConnection;

  /// No description provided for @emberSettingsConfigMixins.
  ///
  /// In en, this message translates to:
  /// **'Config mixins'**
  String get emberSettingsConfigMixins;

  /// No description provided for @emberSettingsConfigSCutRestore.
  ///
  /// In en, this message translates to:
  /// **'{length} config(s) cut — restore them here'**
  String emberSettingsConfigSCutRestore(String length);

  /// No description provided for @emberSettingsConflictWarnings.
  ///
  /// In en, this message translates to:
  /// **'Conflict warnings'**
  String get emberSettingsConflictWarnings;

  /// No description provided for @emberSettingsConnectToWiFi.
  ///
  /// In en, this message translates to:
  /// **'Connect to Wi-Fi to see the address.'**
  String get emberSettingsConnectToWiFi;

  /// No description provided for @emberSettingsConnectedButBlockedAlert.
  ///
  /// In en, this message translates to:
  /// **'Connected-but-blocked alert'**
  String get emberSettingsConnectedButBlockedAlert;

  /// No description provided for @emberSettingsAutoFreezeDiagnostics.
  ///
  /// In en, this message translates to:
  /// **'Automatic freeze & tunnel diagnostics'**
  String get emberSettingsAutoFreezeDiagnostics;

  /// No description provided for @emberSettingsAutoFreezeDiagnosticsSub.
  ///
  /// In en, this message translates to:
  /// **'Journal a freeze finding and probe 4 fixed sites through the tunnel when a proof fails. Off: nothing runs automatically; manual checks still work'**
  String get emberSettingsAutoFreezeDiagnosticsSub;

  /// No description provided for @emberSettingsConnectionColumns.
  ///
  /// In en, this message translates to:
  /// **'Connection columns'**
  String get emberSettingsConnectionColumns;

  /// No description provided for @emberSettingsCopied.
  ///
  /// In en, this message translates to:
  /// **'Copied.'**
  String get emberSettingsCopied;

  /// No description provided for @emberSettingsCoreCrashAutoRecovery.
  ///
  /// In en, this message translates to:
  /// **'Core crash auto-recovery'**
  String get emberSettingsCoreCrashAutoRecovery;

  /// No description provided for @emberSettingsCoreEngineAndCrash.
  ///
  /// In en, this message translates to:
  /// **'Core, engine and crash logs for every engine'**
  String get emberSettingsCoreEngineAndCrash;

  /// No description provided for @emberSettingsCoreSettings.
  ///
  /// In en, this message translates to:
  /// **'Core settings'**
  String get emberSettingsCoreSettings;

  /// No description provided for @emberSettingsCoresTestingAtOnceWhen.
  ///
  /// In en, this message translates to:
  /// **'Cores testing at once when pinging a subscription or group'**
  String get emberSettingsCoresTestingAtOnceWhen;

  /// No description provided for @emberSettingsCouldNotBeRead.
  ///
  /// In en, this message translates to:
  /// **'Could not be read from the core — tap to retry'**
  String get emberSettingsCouldNotBeRead;

  /// No description provided for @emberSettingsCreatedOnTheNext.
  ///
  /// In en, this message translates to:
  /// **'Created on the next fetch'**
  String get emberSettingsCreatedOnTheNext;

  /// No description provided for @emberSettingsCurrentVersion.
  ///
  /// In en, this message translates to:
  /// **'Current version'**
  String get emberSettingsCurrentVersion;

  /// No description provided for @emberSettingsCustomChains.
  ///
  /// In en, this message translates to:
  /// **'Custom chains'**
  String get emberSettingsCustomChains;

  /// No description provided for @emberSettingsCustomDnsHosts.
  ///
  /// In en, this message translates to:
  /// **'Custom DNS hosts'**
  String get emberSettingsCustomDnsHosts;

  /// No description provided for @emberSettingsCutAfterConsecutiveUnanswered.
  ///
  /// In en, this message translates to:
  /// **'Cut after {pingSweepFailStrikes} consecutive unanswered sweeps'**
  String emberSettingsCutAfterConsecutiveUnanswered(
    String pingSweepFailStrikes,
  );

  /// No description provided for @emberSettingsDailyProblemReport.
  ///
  /// In en, this message translates to:
  /// **'Daily problem report'**
  String get emberSettingsDailyProblemReport;

  /// No description provided for @emberSettingsDamagedSkipped.
  ///
  /// In en, this message translates to:
  /// **'{restoreOk} {skipped} damaged {value} skipped.'**
  String emberSettingsDamagedSkipped(
    String restoreOk,
    String skipped,
    String value,
  );

  /// No description provided for @emberSettingsDedicatedBrowserPort.
  ///
  /// In en, this message translates to:
  /// **'Dedicated browser port'**
  String get emberSettingsDedicatedBrowserPort;

  /// No description provided for @emberSettingsDelayBetweenFragmentsMs.
  ///
  /// In en, this message translates to:
  /// **'Delay between fragments (ms)'**
  String get emberSettingsDelayBetweenFragmentsMs;

  /// No description provided for @emberSettingsDelayTestTimeout.
  ///
  /// In en, this message translates to:
  /// **'Delay test timeout'**
  String get emberSettingsDelayTestTimeout;

  /// No description provided for @emberSettingsDelayTestsTheStarred.
  ///
  /// In en, this message translates to:
  /// **'Delay-tests the starred configs on an interval so dead favourites are visible before you need them'**
  String get emberSettingsDelayTestsTheStarred;

  /// No description provided for @emberSettingsDestinationOverrideForHttp.
  ///
  /// In en, this message translates to:
  /// **'Destination override for HTTP traffic'**
  String get emberSettingsDestinationOverrideForHttp;

  /// No description provided for @emberSettingsDestinationOverrideForQuic.
  ///
  /// In en, this message translates to:
  /// **'Destination override for QUIC traffic'**
  String get emberSettingsDestinationOverrideForQuic;

  /// No description provided for @emberSettingsDestinationOverrideForTls.
  ///
  /// In en, this message translates to:
  /// **'Destination override for TLS (SNI)'**
  String get emberSettingsDestinationOverrideForTls;

  /// No description provided for @emberSettingsDeviceHwidHeader.
  ///
  /// In en, this message translates to:
  /// **'Device HWID header'**
  String get emberSettingsDeviceHwidHeader;

  /// No description provided for @emberSettingsDeviceId.
  ///
  /// In en, this message translates to:
  /// **'Device ID'**
  String get emberSettingsDeviceId;

  /// No description provided for @emberSettingsDeviceIdCopied.
  ///
  /// In en, this message translates to:
  /// **'Device ID copied'**
  String get emberSettingsDeviceIdCopied;

  /// No description provided for @emberSettingsDiagnosticsPullByQr.
  ///
  /// In en, this message translates to:
  /// **'Diagnostics pull by QR'**
  String get emberSettingsDiagnosticsPullByQr;

  /// No description provided for @emberSettingsDialThroughTheByedpi.
  ///
  /// In en, this message translates to:
  /// **'Dial through the ByeDPI desync proxy in front of the proxy server — the DPI Lab’s zap strategies, picked by hand. Applies at next connect.'**
  String get emberSettingsDialThroughTheByedpi;

  /// No description provided for @emberSettingsDisableDnsCache.
  ///
  /// In en, this message translates to:
  /// **'Disable DNS cache'**
  String get emberSettingsDisableDnsCache;

  /// No description provided for @emberSettingsDisconnectsAtPerSession.
  ///
  /// In en, this message translates to:
  /// **'Disconnects at {latDigits} per session (warns at 80%)'**
  String emberSettingsDisconnectsAtPerSession(String latDigits);

  /// No description provided for @emberSettingsDisconnectsTheRunningEngine.
  ///
  /// In en, this message translates to:
  /// **'Disconnects the running engine when the device sleeps, instead of holding the tunnel overnight. Acts while the app process is alive. Off: sleep behaviour is unchanged.'**
  String get emberSettingsDisconnectsTheRunningEngine;

  /// No description provided for @emberSettingsDiscoverWorkingEndpointsWith.
  ///
  /// In en, this message translates to:
  /// **'Discover working endpoints with the SenPaiScanner engine; import the top results as profiles'**
  String get emberSettingsDiscoverWorkingEndpointsWith;

  /// No description provided for @emberSettingsDnsFallback.
  ///
  /// In en, this message translates to:
  /// **'DNS fallback'**
  String get emberSettingsDnsFallback;

  /// No description provided for @emberSettingsDnsGroup.
  ///
  /// In en, this message translates to:
  /// **'DNS group'**
  String get emberSettingsDnsGroup;

  /// No description provided for @emberSettingsDnsTcpTlsFirst.
  ///
  /// In en, this message translates to:
  /// **'DNS → TCP → TLS → first request, with the remedy for the first failed rung'**
  String get emberSettingsDnsTcpTlsFirst;

  /// No description provided for @emberSettingsDownloadedReadyToInstall.
  ///
  /// In en, this message translates to:
  /// **'Downloaded — ready to install · UNVERIFIED (the feed published no checksum)'**
  String get emberSettingsDownloadedReadyToInstall;

  /// No description provided for @emberSettingsDownloadedReadyToInstall2.
  ///
  /// In en, this message translates to:
  /// **'Downloaded — ready to install · checksum verified'**
  String get emberSettingsDownloadedReadyToInstall2;

  /// No description provided for @emberSettingsDownloading.
  ///
  /// In en, this message translates to:
  /// **'Downloading… {latDigits}%'**
  String emberSettingsDownloading(String latDigits);

  /// No description provided for @emberSettingsDpiLabRacing.
  ///
  /// In en, this message translates to:
  /// **'DPI Lab racing'**
  String get emberSettingsDpiLabRacing;

  /// No description provided for @emberSettingsDpiStrategyLab.
  ///
  /// In en, this message translates to:
  /// **'DPI Strategy Lab'**
  String get emberSettingsDpiStrategyLab;

  /// No description provided for @emberSettingsDropsEveryUdpPacket.
  ///
  /// In en, this message translates to:
  /// **'Drops every UDP packet to port 443, QUIC or not, so apps fall back to TCP. V2Ray sessions only — it does not cover DNS-over-QUIC, which resolves on the local endpoint (build 2125, audit A25-35).'**
  String get emberSettingsDropsEveryUdpPacket;

  /// No description provided for @emberSettingsDynamicProtocolSelection.
  ///
  /// In en, this message translates to:
  /// **'Dynamic protocol selection (V2Ray only)'**
  String get emberSettingsDynamicProtocolSelection;

  /// No description provided for @emberSettingsEmberBackup.
  ///
  /// In en, this message translates to:
  /// **'Ember backup'**
  String get emberSettingsEmberBackup;

  /// No description provided for @emberSettingsEmberKeptACopy.
  ///
  /// In en, this message translates to:
  /// **'Ember kept a copy of the damaged file and started from defaults. Your app lock PIN and GitHub sync sign-in did not survive — set them up again here.'**
  String get emberSettingsEmberKeptACopy;

  /// No description provided for @emberSettingsEnablesTheScanPage.
  ///
  /// In en, this message translates to:
  /// **'Enables the scan page: real TLS handshakes to candidate fronts, ranked by answer time'**
  String get emberSettingsEnablesTheScanPage;

  /// No description provided for @emberSettingsEncryptedBackupOfYour.
  ///
  /// In en, this message translates to:
  /// **'Encrypted backup of your configs in your own GitHub'**
  String get emberSettingsEncryptedBackupOfYour;

  /// No description provided for @emberSettingsEngineLogs.
  ///
  /// In en, this message translates to:
  /// **'Engine logs'**
  String get emberSettingsEngineLogs;

  /// No description provided for @emberSettingsEnterAPassword.
  ///
  /// In en, this message translates to:
  /// **'Enter a password.'**
  String get emberSettingsEnterAPassword;

  /// No description provided for @emberSettingsEnterAPortBetween.
  ///
  /// In en, this message translates to:
  /// **'Enter a port between 1024 and 65535.'**
  String get emberSettingsEnterAPortBetween;

  /// No description provided for @emberSettingsEnterAPortNumber.
  ///
  /// In en, this message translates to:
  /// **'Enter a port number.'**
  String get emberSettingsEnterAPortNumber;

  /// No description provided for @emberSettingsEnterAUsername.
  ///
  /// In en, this message translates to:
  /// **'Enter a username.'**
  String get emberSettingsEnterAUsername;

  /// No description provided for @emberSettingsEnterAUsernameAnd.
  ///
  /// In en, this message translates to:
  /// **'Enter a username and password — until then the local proxies have no login.'**
  String get emberSettingsEnterAUsernameAnd;

  /// No description provided for @emberSettingsEnterAUsernameAnd2.
  ///
  /// In en, this message translates to:
  /// **'Enter a username and password — until then the shared proxy has no login.'**
  String get emberSettingsEnterAUsernameAnd2;

  /// No description provided for @emberSettingsEveryMinutes.
  ///
  /// In en, this message translates to:
  /// **'Every {scheduledTestIntervalMin} minutes'**
  String emberSettingsEveryMinutes(String scheduledTestIntervalMin);

  /// No description provided for @emberSettingsExcludedExitCountries.
  ///
  /// In en, this message translates to:
  /// **'Excluded exit countries'**
  String get emberSettingsExcludedExitCountries;

  /// No description provided for @emberSettingsExitMonitor.
  ///
  /// In en, this message translates to:
  /// **'Exit monitor'**
  String get emberSettingsExitMonitor;

  /// No description provided for @emberSettingsExperimentalMozillaSServers.
  ///
  /// In en, this message translates to:
  /// **'Experimental: Mozilla\'s servers may not accept HTTP/1.1. If the connection fails, switch back to HTTP/2.'**
  String get emberSettingsExperimentalMozillaSServers;

  /// No description provided for @emberSettingsFallbackChain.
  ///
  /// In en, this message translates to:
  /// **'Fallback chain'**
  String get emberSettingsFallbackChain;

  /// No description provided for @emberSettingsFallbackDns.
  ///
  /// In en, this message translates to:
  /// **'Fallback DNS'**
  String get emberSettingsFallbackDns;

  /// No description provided for @emberSettingsFallbackGroups.
  ///
  /// In en, this message translates to:
  /// **'Fallback groups'**
  String get emberSettingsFallbackGroups;

  /// No description provided for @emberSettingsFastFailover.
  ///
  /// In en, this message translates to:
  /// **'Fast failover'**
  String get emberSettingsFastFailover;

  /// No description provided for @emberSettingsFetchARemoteRule.
  ///
  /// In en, this message translates to:
  /// **'Fetch a remote rule-set and merge it into the custom rule lists above'**
  String get emberSettingsFetchARemoteRule;

  /// No description provided for @emberSettingsFetchViaTunnel.
  ///
  /// In en, this message translates to:
  /// **'Fetch via tunnel'**
  String get emberSettingsFetchViaTunnel;

  /// No description provided for @emberSettingsFetchedThroughAnotherEngine.
  ///
  /// In en, this message translates to:
  /// **'Fetched through another engine; tap Prepare to refresh it'**
  String get emberSettingsFetchedThroughAnotherEngine;

  /// No description provided for @emberSettingsFilteringProbe.
  ///
  /// In en, this message translates to:
  /// **'Filtering probe'**
  String get emberSettingsFilteringProbe;

  /// No description provided for @emberSettingsFindingTheLocalAddress.
  ///
  /// In en, this message translates to:
  /// **'Finding the local address…'**
  String get emberSettingsFindingTheLocalAddress;

  /// No description provided for @emberSettingsFindsWhichFrontsThis.
  ///
  /// In en, this message translates to:
  /// **'Finds which fronts this network lets through'**
  String get emberSettingsFindsWhichFrontsThis;

  /// No description provided for @emberSettingsFixedPerEngineV2ray.
  ///
  /// In en, this message translates to:
  /// **'Fixed per engine: V2Ray and WARP offer Pause and Switch server; Psiphon, Lantern and OpenVPN offer Disconnect.'**
  String get emberSettingsFixedPerEngineV2ray;

  /// No description provided for @emberSettingsForTheDomainsIn.
  ///
  /// In en, this message translates to:
  /// **'For the domains in your rules, the sing-box engine shows a filter a fake TLS hello with a decoy name before the real handshake. Off: no fake hellos, as before.'**
  String get emberSettingsForTheDomainsIn;

  /// No description provided for @emberSettingsFragmentInterval.
  ///
  /// In en, this message translates to:
  /// **'Fragment interval'**
  String get emberSettingsFragmentInterval;

  /// No description provided for @emberSettingsFragmentLength.
  ///
  /// In en, this message translates to:
  /// **'Fragment length'**
  String get emberSettingsFragmentLength;

  /// No description provided for @emberSettingsFragmentPackets.
  ///
  /// In en, this message translates to:
  /// **'Fragment packets'**
  String get emberSettingsFragmentPackets;

  /// No description provided for @emberSettingsFragmentViaFinalmask.
  ///
  /// In en, this message translates to:
  /// **'Fragment via FinalMask'**
  String get emberSettingsFragmentViaFinalmask;

  /// No description provided for @emberSettingsGatherConfigsIntoGroups.
  ///
  /// In en, this message translates to:
  /// **'Gather configs into groups by your own rules (protocol, name, latency, …)'**
  String get emberSettingsGatherConfigsIntoGroups;

  /// No description provided for @emberSettingsGeckoPacketSizesHysteria2.
  ///
  /// In en, this message translates to:
  /// **'Gecko packet sizes (Hysteria2)'**
  String get emberSettingsGeckoPacketSizesHysteria2;

  /// No description provided for @emberSettingsGlobalAndIranianResolvers.
  ///
  /// In en, this message translates to:
  /// **'Global and Iranian resolvers — fills the remote DNS field'**
  String get emberSettingsGlobalAndIranianResolvers;

  /// No description provided for @emberSettingsGlobalAndIranianResolvers2.
  ///
  /// In en, this message translates to:
  /// **'Global and Iranian resolvers — fills the local DNS field'**
  String get emberSettingsGlobalAndIranianResolvers2;

  /// No description provided for @emberSettingsGoogleCloudflareAndQuad9.
  ///
  /// In en, this message translates to:
  /// **'Google, Cloudflare and Quad9 asked in turn; the working one sticks'**
  String get emberSettingsGoogleCloudflareAndQuad9;

  /// No description provided for @emberSettingsGuardianPass.
  ///
  /// In en, this message translates to:
  /// **'Guardian pass'**
  String get emberSettingsGuardianPass;

  /// No description provided for @emberSettingsGuidedDiagnosis.
  ///
  /// In en, this message translates to:
  /// **'Guided diagnosis'**
  String get emberSettingsGuidedDiagnosis;

  /// No description provided for @emberSettingsHealthTestInterval.
  ///
  /// In en, this message translates to:
  /// **'Health test interval'**
  String get emberSettingsHealthTestInterval;

  /// No description provided for @emberSettingsHiddenTapToChoose.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} hidden — tap to choose what the connections view shows'**
  String emberSettingsHiddenTapToChoose(String latDigits);

  /// No description provided for @emberSettingsHoursBetweenAutomaticSubscription.
  ///
  /// In en, this message translates to:
  /// **'Hours between automatic subscription updates'**
  String get emberSettingsHoursBetweenAutomaticSubscription;

  /// No description provided for @emberSettingsHowLongEachTest.
  ///
  /// In en, this message translates to:
  /// **'How long each test request waits for an answer'**
  String get emberSettingsHowLongEachTest;

  /// No description provided for @emberSettingsHowOftenTheScheduled.
  ///
  /// In en, this message translates to:
  /// **'How often the scheduled test may run'**
  String get emberSettingsHowOftenTheScheduled;

  /// No description provided for @emberSettingsHowThisNetworkTreats.
  ///
  /// In en, this message translates to:
  /// **'How this network treats UDP, DNS and TLS names'**
  String get emberSettingsHowThisNetworkTreats;

  /// No description provided for @emberSettingsHowTunnelPacketsReach.
  ///
  /// In en, this message translates to:
  /// **'How tunnel packets reach the V2Ray core. Hev is the new bridge; Legacy tunlink is the pre-2155 one. Applies at next connect.'**
  String get emberSettingsHowTunnelPacketsReach;

  /// No description provided for @emberSettingsIfAConnectedConfig.
  ///
  /// In en, this message translates to:
  /// **'If a connected config dies, move to the next in its group automatically — a manual connect always tries exactly the config you picked'**
  String get emberSettingsIfAConnectedConfig;

  /// No description provided for @emberSettingsIfASidecarEngine.
  ///
  /// In en, this message translates to:
  /// **'If a sidecar engine (sing-box, Mieru, Sudoku) stops mid-session, restart just that engine once — the tunnel stays up — before falling back to reconnecting the whole session'**
  String get emberSettingsIfASidecarEngine;

  /// No description provided for @emberSettingsIfNoMatch.
  ///
  /// In en, this message translates to:
  /// **'If no match'**
  String get emberSettingsIfNoMatch;

  /// No description provided for @emberSettingsIfTheTunnelDrops.
  ///
  /// In en, this message translates to:
  /// **'If the tunnel drops by itself, reconnect automatically. A manual disconnect never reconnects.'**
  String get emberSettingsIfTheTunnelDrops;

  /// No description provided for @emberSettingsIfTheTunnelFreezes.
  ///
  /// In en, this message translates to:
  /// **'If the tunnel freezes, switch shapes and then configs automatically'**
  String get emberSettingsIfTheTunnelFreezes;

  /// No description provided for @emberSettingsIfTheV2rayCore.
  ///
  /// In en, this message translates to:
  /// **'If the V2Ray core itself crashes mid-session, restart it in place (up to the restart budget) instead of closing the VPN at once; when it cannot be revived the session still closes and says why'**
  String get emberSettingsIfTheV2rayCore;

  /// No description provided for @emberSettingsImportRuleSetFrom.
  ///
  /// In en, this message translates to:
  /// **'Import rule-set from URL'**
  String get emberSettingsImportRuleSetFrom;

  /// No description provided for @emberSettingsImportSafetyFilter.
  ///
  /// In en, this message translates to:
  /// **'Import safety filter'**
  String get emberSettingsImportSafetyFilter;

  /// No description provided for @emberSettingsImportedEntriesFromRule.
  ///
  /// In en, this message translates to:
  /// **'Imported {convertedValues} entries from {convertedEntries} rule(s).{value}'**
  String emberSettingsImportedEntriesFromRule(
    String convertedValues,
    String convertedEntries,
    String value,
  );

  /// No description provided for @emberSettingsInstallUnverified.
  ///
  /// In en, this message translates to:
  /// **'Install — UNVERIFIED'**
  String get emberSettingsInstallUnverified;

  /// No description provided for @emberSettingsInterfaceMtuForEvery.
  ///
  /// In en, this message translates to:
  /// **'Interface MTU for every engine — smaller values help on networks that fragment packets. Applies at next connect.'**
  String get emberSettingsInterfaceMtuForEvery;

  /// No description provided for @emberSettingsIpVersionForMozilla.
  ///
  /// In en, this message translates to:
  /// **'IP version for Mozilla servers'**
  String get emberSettingsIpVersionForMozilla;

  /// No description provided for @emberSettingsIranFeatures2147.
  ///
  /// In en, this message translates to:
  /// **'Iran features (2147)'**
  String get emberSettingsIranFeatures2147;

  /// No description provided for @emberSettingsIsoCountryCodesE.
  ///
  /// In en, this message translates to:
  /// **'ISO country codes (e.g. IR, CN, RU). Automatic selection skips configs that exit there; tapping one yourself still connects it.'**
  String get emberSettingsIsoCountryCodesE;

  /// No description provided for @emberSettingsJournalAPlainWarning.
  ///
  /// In en, this message translates to:
  /// **'Journal a plain warning when a connected session carries no traffic'**
  String get emberSettingsJournalAPlainWarning;

  /// No description provided for @emberSettingsKeepAReadingOf.
  ///
  /// In en, this message translates to:
  /// **'Keep a reading of your direct address while no session runs, and warn if a connected session\'s exit turns out to be that same address — the sign traffic is escaping the tunnel'**
  String get emberSettingsKeepAReadingOf;

  /// No description provided for @emberSettingsKeys.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} keys'**
  String emberSettingsKeys(String latDigits);

  /// No description provided for @emberSettingsKillSwitch.
  ///
  /// In en, this message translates to:
  /// **'Kill switch'**
  String get emberSettingsKillSwitch;

  /// No description provided for @emberSettingsLanSharing.
  ///
  /// In en, this message translates to:
  /// **'LAN sharing'**
  String get emberSettingsLanSharing;

  /// No description provided for @emberSettingsLauncherShortcuts.
  ///
  /// In en, this message translates to:
  /// **'Launcher shortcuts'**
  String get emberSettingsLauncherShortcuts;

  /// No description provided for @emberSettingsLeakDetectionWarnings.
  ///
  /// In en, this message translates to:
  /// **'Leak detection warnings'**
  String get emberSettingsLeakDetectionWarnings;

  /// No description provided for @emberSettingsLeakTest.
  ///
  /// In en, this message translates to:
  /// **'Leak test'**
  String get emberSettingsLeakTest;

  /// No description provided for @emberSettingsLegacyTunlink.
  ///
  /// In en, this message translates to:
  /// **'Legacy tunlink'**
  String get emberSettingsLegacyTunlink;

  /// No description provided for @emberSettingsLiveUpDownRates.
  ///
  /// In en, this message translates to:
  /// **'Live up/down rates in the VPN notification'**
  String get emberSettingsLiveUpDownRates;

  /// No description provided for @emberSettingsLocalDnsPresets.
  ///
  /// In en, this message translates to:
  /// **'Local DNS presets'**
  String get emberSettingsLocalDnsPresets;

  /// No description provided for @emberSettingsLocalProxy.
  ///
  /// In en, this message translates to:
  /// **'Local proxy'**
  String get emberSettingsLocalProxy;

  /// No description provided for @emberSettingsLongPressTheApp.
  ///
  /// In en, this message translates to:
  /// **'Long-press the app icon to connect straight to a starred config'**
  String get emberSettingsLongPressTheApp;

  /// No description provided for @emberSettingsMuxConcurrency.
  ///
  /// In en, this message translates to:
  /// **'Mux concurrency'**
  String get emberSettingsMuxConcurrency;

  /// No description provided for @emberSettingsNamesUnsupportedProtocolsAt.
  ///
  /// In en, this message translates to:
  /// **'Names unsupported protocols at import and warns about local endpoints and tracker-shaped link payloads. Warns — never blocks'**
  String get emberSettingsNamesUnsupportedProtocolsAt;

  /// No description provided for @emberSettingsNoConfigSelected.
  ///
  /// In en, this message translates to:
  /// **'No config selected'**
  String get emberSettingsNoConfigSelected;

  /// No description provided for @emberSettingsNoProblemsRecordedToday.
  ///
  /// In en, this message translates to:
  /// **'No problems recorded today'**
  String get emberSettingsNoProblemsRecordedToday;

  /// No description provided for @emberSettingsNoiseDecoyHysteria2.
  ///
  /// In en, this message translates to:
  /// **'Noise decoy (Hysteria2)'**
  String get emberSettingsNoiseDecoyHysteria2;

  /// No description provided for @emberSettingsNotCheckedYet.
  ///
  /// In en, this message translates to:
  /// **'Not checked yet'**
  String get emberSettingsNotCheckedYet;

  /// No description provided for @emberSettingsNotDownloadedYetUntil.
  ///
  /// In en, this message translates to:
  /// **'Not downloaded yet — until they arrive, every destination rides the proxy. The app retries automatically.'**
  String get emberSettingsNotDownloadedYetUntil;

  /// No description provided for @emberSettingsNothingQuarantined.
  ///
  /// In en, this message translates to:
  /// **'Nothing quarantined'**
  String get emberSettingsNothingQuarantined;

  /// No description provided for @emberSettingsNotificationActions.
  ///
  /// In en, this message translates to:
  /// **'Notification actions'**
  String get emberSettingsNotificationActions;

  /// No description provided for @emberSettingsOffAFailedConnect.
  ///
  /// In en, this message translates to:
  /// **'Off — a failed connect stays failed'**
  String get emberSettingsOffAFailedConnect;

  /// No description provided for @emberSettingsOffNothingIsRecorded.
  ///
  /// In en, this message translates to:
  /// **'Off — nothing is recorded'**
  String get emberSettingsOffNothingIsRecorded;

  /// No description provided for @emberSettingsOffSessionsAreNot.
  ///
  /// In en, this message translates to:
  /// **'Off — sessions are not capped'**
  String get emberSettingsOffSessionsAreNot;

  /// No description provided for @emberSettingsOffSetADonor.
  ///
  /// In en, this message translates to:
  /// **'Off — set a donor in Account to fetch the pass'**
  String get emberSettingsOffSetADonor;

  /// No description provided for @emberSettingsOffSetAPin.
  ///
  /// In en, this message translates to:
  /// **'Off — set a PIN to gate the app'**
  String get emberSettingsOffSetAPin;

  /// No description provided for @emberSettingsOffTheLauncherShows.
  ///
  /// In en, this message translates to:
  /// **'Off — the launcher shows the Ember icon'**
  String get emberSettingsOffTheLauncherShows;

  /// No description provided for @emberSettingsOn.
  ///
  /// In en, this message translates to:
  /// **'On — {value}'**
  String emberSettingsOn(String value);

  /// No description provided for @emberSettingsOnAFailedConnect.
  ///
  /// In en, this message translates to:
  /// **'On a failed connect, try the next server in the same location right away'**
  String get emberSettingsOnAFailedConnect;

  /// No description provided for @emberSettingsOnAPinIs.
  ///
  /// In en, this message translates to:
  /// **'On — a PIN is asked when the app opens'**
  String get emberSettingsOnAPinIs;

  /// No description provided for @emberSettingsOnBootUntrustedWi.
  ///
  /// In en, this message translates to:
  /// **'On — boot, untrusted Wi-Fi, network change'**
  String get emberSettingsOnBootUntrustedWi;

  /// No description provided for @emberSettingsOnDemand.
  ///
  /// In en, this message translates to:
  /// **'On demand'**
  String get emberSettingsOnDemand;

  /// No description provided for @emberSettingsOnMobileData.
  ///
  /// In en, this message translates to:
  /// **'On mobile data'**
  String get emberSettingsOnMobileData;

  /// No description provided for @emberSettingsOnPinOrBiometrics.
  ///
  /// In en, this message translates to:
  /// **'On — PIN or biometrics asked when the app opens'**
  String get emberSettingsOnPinOrBiometrics;

  /// No description provided for @emberSettingsOnProblemsAreJournaled.
  ///
  /// In en, this message translates to:
  /// **'On — problems are journaled for the daily digest'**
  String get emberSettingsOnProblemsAreJournaled;

  /// No description provided for @emberSettingsOnTheLauncherShows.
  ///
  /// In en, this message translates to:
  /// **'On — the launcher shows a plain \"Notes\" icon'**
  String get emberSettingsOnTheLauncherShows;

  /// No description provided for @emberSettingsOnWiFi.
  ///
  /// In en, this message translates to:
  /// **'On Wi-Fi'**
  String get emberSettingsOnWiFi;

  /// No description provided for @emberSettingsOnePerLineName.
  ///
  /// In en, this message translates to:
  /// **'One per line: name = IP. Answered by the tunnel’s DNS before any resolver is asked.'**
  String get emberSettingsOnePerLineName;

  /// No description provided for @emberSettingsOneTapRoutingExceptions.
  ///
  /// In en, this message translates to:
  /// **'One-tap routing exceptions for known services'**
  String get emberSettingsOneTapRoutingExceptions;

  /// No description provided for @emberSettingsOpenTheSenpaiScanner.
  ///
  /// In en, this message translates to:
  /// **'Open the Senpai scanner'**
  String get emberSettingsOpenTheSenpaiScanner;

  /// No description provided for @emberSettingsOpenTheStrategyLab.
  ///
  /// In en, this message translates to:
  /// **'Open the Strategy Lab'**
  String get emberSettingsOpenTheStrategyLab;

  /// No description provided for @emberSettingsOtherDevicesMustLog.
  ///
  /// In en, this message translates to:
  /// **'Other devices must log in to use the tunnel'**
  String get emberSettingsOtherDevicesMustLog;

  /// No description provided for @emberSettingsOtherDevicesOnYour.
  ///
  /// In en, this message translates to:
  /// **'Other devices on your Wi-Fi can use this tunnel as a proxy. Applies at next connect.'**
  String get emberSettingsOtherDevicesOnYour;

  /// No description provided for @emberSettingsPanelLocationsExitsAnd.
  ///
  /// In en, this message translates to:
  /// **'Panel locations, exits and connect'**
  String get emberSettingsPanelLocationsExitsAnd;

  /// No description provided for @emberSettingsPanelsWillSeeA.
  ///
  /// In en, this message translates to:
  /// **'Panels will see a new device'**
  String get emberSettingsPanelsWillSeeA;

  /// No description provided for @emberSettingsPerServiceExceptions.
  ///
  /// In en, this message translates to:
  /// **'Per-service exceptions'**
  String get emberSettingsPerServiceExceptions;

  /// No description provided for @emberSettingsPingSweepAutoCut.
  ///
  /// In en, this message translates to:
  /// **'Ping sweep & auto-cut'**
  String get emberSettingsPingSweepAutoCut;

  /// No description provided for @emberSettingsPreResolveSubscriptionServers.
  ///
  /// In en, this message translates to:
  /// **'Pre-resolve subscription servers'**
  String get emberSettingsPreResolveSubscriptionServers;

  /// No description provided for @emberSettingsPriorityFailover.
  ///
  /// In en, this message translates to:
  /// **'Priority failover: {name}'**
  String emberSettingsPriorityFailover(String name);

  /// No description provided for @emberSettingsPrivacySync.
  ///
  /// In en, this message translates to:
  /// **'Privacy & sync'**
  String get emberSettingsPrivacySync;

  /// No description provided for @emberSettingsProbesLabCandidatesFour.
  ///
  /// In en, this message translates to:
  /// **'Probes Lab candidates four at a time instead of one by one — faster, and the cores contend'**
  String get emberSettingsProbesLabCandidatesFour;

  /// No description provided for @emberSettingsProbesThePathBefore.
  ///
  /// In en, this message translates to:
  /// **'Probes the path before connecting and uses the largest MTU that answers'**
  String get emberSettingsProbesThePathBefore;

  /// No description provided for @emberSettingsProbesThePathBefore2.
  ///
  /// In en, this message translates to:
  /// **'Probes the path before connecting and uses the largest MTU that answers — last found {autoMtuFound}'**
  String emberSettingsProbesThePathBefore2(String autoMtuFound);

  /// No description provided for @emberSettingsProblemRecordedToday.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} problem{value} recorded today'**
  String emberSettingsProblemRecordedToday(String latDigits, String value);

  /// No description provided for @emberSettingsProfilesInside.
  ///
  /// In en, this message translates to:
  /// **'Profiles inside'**
  String get emberSettingsProfilesInside;

  /// No description provided for @emberSettingsProviderDnsForServers.
  ///
  /// In en, this message translates to:
  /// **'Provider DNS for servers'**
  String get emberSettingsProviderDnsForServers;

  /// No description provided for @emberSettingsQuarantineList.
  ///
  /// In en, this message translates to:
  /// **'Quarantine list'**
  String get emberSettingsQuarantineList;

  /// No description provided for @emberSettingsRaceTheFallbackGroup.
  ///
  /// In en, this message translates to:
  /// **'Race the fallback group\'s endpoints in parallel and dial the first that answers'**
  String get emberSettingsRaceTheFallbackGroup;

  /// No description provided for @emberSettingsRalysndEmberBuild.
  ///
  /// In en, this message translates to:
  /// **'Ralysnd Ember {appVersion} • build {latDigits}'**
  String emberSettingsRalysndEmberBuild(String appVersion, String latDigits);

  /// No description provided for @emberSettingsRandomizedFragmentGeometry.
  ///
  /// In en, this message translates to:
  /// **'Randomized fragment geometry'**
  String get emberSettingsRandomizedFragmentGeometry;

  /// No description provided for @emberSettingsReChecksTheExit.
  ///
  /// In en, this message translates to:
  /// **'Re-checks the exit every minute while connected and journals a mid-session exit move'**
  String get emberSettingsReChecksTheExit;

  /// No description provided for @emberSettingsReTestEveryConfig.
  ///
  /// In en, this message translates to:
  /// **'Re-test the selected subscription with the real delay test on a schedule while the app runs'**
  String get emberSettingsReTestEveryConfig;

  /// No description provided for @emberSettingsReceiveFromAnotherDevice.
  ///
  /// In en, this message translates to:
  /// **'Receive from another device'**
  String get emberSettingsReceiveFromAnotherDevice;

  /// No description provided for @emberSettingsReconnectAttempts.
  ///
  /// In en, this message translates to:
  /// **'Reconnect attempts'**
  String get emberSettingsReconnectAttempts;

  /// No description provided for @emberSettingsReconnectDelay.
  ///
  /// In en, this message translates to:
  /// **'Reconnect delay'**
  String get emberSettingsReconnectDelay;

  /// No description provided for @emberSettingsRecordEachConfigS.
  ///
  /// In en, this message translates to:
  /// **'Record each config\'s traffic by the hour, for the chart below'**
  String get emberSettingsRecordEachConfigS;

  /// No description provided for @emberSettingsRegenerateDeviceId.
  ///
  /// In en, this message translates to:
  /// **'Regenerate device ID'**
  String get emberSettingsRegenerateDeviceId;

  /// No description provided for @emberSettingsRegionhopServerPsiphonExits.
  ///
  /// In en, this message translates to:
  /// **'RegionHop (server Psiphon exits)'**
  String get emberSettingsRegionhopServerPsiphonExits;

  /// No description provided for @emberSettingsReleaseIsPublishedBut.
  ///
  /// In en, this message translates to:
  /// **'Release {value} is published, but its version tag has no build number to compare with yours'**
  String emberSettingsReleaseIsPublishedBut(String value);

  /// No description provided for @emberSettingsRequireALoginOn.
  ///
  /// In en, this message translates to:
  /// **'Require a login on this device'**
  String get emberSettingsRequireALoginOn;

  /// No description provided for @emberSettingsRequireUsernameAndPassword.
  ///
  /// In en, this message translates to:
  /// **'Require username and password'**
  String get emberSettingsRequireUsernameAndPassword;

  /// No description provided for @emberSettingsResidentialExitsAddAn.
  ///
  /// In en, this message translates to:
  /// **'Residential exits — add an account'**
  String get emberSettingsResidentialExitsAddAn;

  /// No description provided for @emberSettingsResilientSubscriptionDownload.
  ///
  /// In en, this message translates to:
  /// **'Resilient subscription download'**
  String get emberSettingsResilientSubscriptionDownload;

  /// No description provided for @emberSettingsResolutionOrder.
  ///
  /// In en, this message translates to:
  /// **'Resolution order: {primaryResolver}{value}'**
  String emberSettingsResolutionOrder(String primaryResolver, String value);

  /// No description provided for @emberSettingsResolveASubscriptionS.
  ///
  /// In en, this message translates to:
  /// **'Resolve a subscription\'s server names through the DNS set on that subscription (in its editor), not the network\'s resolver'**
  String get emberSettingsResolveASubscriptionS;

  /// No description provided for @emberSettingsResolveThroughAdguardS.
  ///
  /// In en, this message translates to:
  /// **'Resolve through AdGuard’s filtering DNS'**
  String get emberSettingsResolveThroughAdguardS;

  /// No description provided for @emberSettingsResumeDownload.
  ///
  /// In en, this message translates to:
  /// **'Resume download'**
  String get emberSettingsResumeDownload;

  /// No description provided for @emberSettingsRetry.
  ///
  /// In en, this message translates to:
  /// **'Retry'**
  String get emberSettingsRetry;

  /// No description provided for @emberSettingsReuseTunOnReconnect.
  ///
  /// In en, this message translates to:
  /// **'Reuse TUN on reconnect'**
  String get emberSettingsReuseTunOnReconnect;

  /// No description provided for @emberSettingsL3Bridge.
  ///
  /// In en, this message translates to:
  /// **'L3 bridge (WireGuard / Tailscale)'**
  String get emberSettingsL3Bridge;

  /// No description provided for @emberSettingsL3BridgeOnlyWireguardTailscale.
  ///
  /// In en, this message translates to:
  /// **'WireGuard / Tailscale only — forwards TUN traffic at L3, no SOCKS hop'**
  String get emberSettingsL3BridgeOnlyWireguardTailscale;

  /// No description provided for @emberSettingsRotateTlsFingerprint.
  ///
  /// In en, this message translates to:
  /// **'Rotate TLS fingerprint'**
  String get emberSettingsRotateTlsFingerprint;

  /// No description provided for @emberSettingsRoutingByNetworkType.
  ///
  /// In en, this message translates to:
  /// **'Routing by network type'**
  String get emberSettingsRoutingByNetworkType;

  /// No description provided for @emberSettingsRoutingLists.
  ///
  /// In en, this message translates to:
  /// **'Routing lists'**
  String get emberSettingsRoutingLists;

  /// No description provided for @emberSettingsRoutingPresetForMobile.
  ///
  /// In en, this message translates to:
  /// **'Routing preset for mobile networks'**
  String get emberSettingsRoutingPresetForMobile;

  /// No description provided for @emberSettingsRoutingPresetForWi.
  ///
  /// In en, this message translates to:
  /// **'Routing preset for Wi-Fi networks'**
  String get emberSettingsRoutingPresetForWi;

  /// No description provided for @emberSettingsRule.
  ///
  /// In en, this message translates to:
  /// **'{length} rule{value}'**
  String emberSettingsRule(String length, String value);

  /// No description provided for @emberSettingsRuleSetImport.
  ///
  /// In en, this message translates to:
  /// **'Rule-set import'**
  String get emberSettingsRuleSetImport;

  /// No description provided for @emberSettingsRunDiscoverySeeRemembered.
  ///
  /// In en, this message translates to:
  /// **'Run discovery, see remembered networks'**
  String get emberSettingsRunDiscoverySeeRemembered;

  /// No description provided for @emberSettingsRunSniScan.
  ///
  /// In en, this message translates to:
  /// **'Run SNI scan'**
  String get emberSettingsRunSniScan;

  /// No description provided for @emberSettingsSave.
  ///
  /// In en, this message translates to:
  /// **'SAVE'**
  String get emberSettingsSave;

  /// No description provided for @emberSettingsSaveCancelled.
  ///
  /// In en, this message translates to:
  /// **'Save cancelled'**
  String get emberSettingsSaveCancelled;

  /// No description provided for @emberSettingsSaveToFile.
  ///
  /// In en, this message translates to:
  /// **'Save to file'**
  String get emberSettingsSaveToFile;

  /// No description provided for @emberSettingsSavedChain.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} saved chain{value}'**
  String emberSettingsSavedChain(String latDigits, String value);

  /// No description provided for @emberSettingsScanResumeImportTop.
  ///
  /// In en, this message translates to:
  /// **'Scan, resume, import top results'**
  String get emberSettingsScanResumeImportTop;

  /// No description provided for @emberSettingsScheduledConfigHealthTest.
  ///
  /// In en, this message translates to:
  /// **'Scheduled config health test'**
  String get emberSettingsScheduledConfigHealthTest;

  /// No description provided for @emberSettingsScheduledTestInterval.
  ///
  /// In en, this message translates to:
  /// **'Scheduled test interval'**
  String get emberSettingsScheduledTestInterval;

  /// No description provided for @emberSettingsScheduledTestIntervalMinutes.
  ///
  /// In en, this message translates to:
  /// **'Scheduled test interval (minutes)'**
  String get emberSettingsScheduledTestIntervalMinutes;

  /// No description provided for @emberSettingsScheduledTests.
  ///
  /// In en, this message translates to:
  /// **'Scheduled tests'**
  String get emberSettingsScheduledTests;

  /// No description provided for @emberSettingsSecondsWithoutDownlinkBefore.
  ///
  /// In en, this message translates to:
  /// **'{stallFailoverSeconds} seconds without downlink before the move'**
  String emberSettingsSecondsWithoutDownlinkBefore(String stallFailoverSeconds);

  /// No description provided for @emberSettingsSelected.
  ///
  /// In en, this message translates to:
  /// **'SELECTED'**
  String get emberSettingsSelected;

  /// No description provided for @emberSettingsSelectedOnly.
  ///
  /// In en, this message translates to:
  /// **'Selected only'**
  String get emberSettingsSelectedOnly;

  /// No description provided for @emberSettingsSelfHealingBalancerPools.
  ///
  /// In en, this message translates to:
  /// **'Self-healing balancer pools'**
  String get emberSettingsSelfHealingBalancerPools;

  /// No description provided for @emberSettingsSendThisDeviceS.
  ///
  /// In en, this message translates to:
  /// **'Send this device\'s stable ID (x-hwid) when fetching subscriptions — some panels require it'**
  String get emberSettingsSendThisDeviceS;

  /// No description provided for @emberSettingsSendsMatchesTo.
  ///
  /// In en, this message translates to:
  /// **'Sends matches to {outboundTag}{value}'**
  String emberSettingsSendsMatchesTo(String outboundTag, String value);

  /// No description provided for @emberSettingsSendsRandomDecoyPackets.
  ///
  /// In en, this message translates to:
  /// **'Sends random decoy packets on the Hysteria2 socket just before the real handshake, so a filter\'s first read is noise. Off: no decoy packets, as before.'**
  String get emberSettingsSendsRandomDecoyPackets;

  /// No description provided for @emberSettingsSenpaiScanner.
  ///
  /// In en, this message translates to:
  /// **'Senpai scanner'**
  String get emberSettingsSenpaiScanner;

  /// No description provided for @emberSettingsServesShadowsocksConfigsWhose.
  ///
  /// In en, this message translates to:
  /// **'Serves Shadowsocks configs whose link carries a shadow-tls plugin through the sing-box engine, with the TLS front applied (TCP only — ShadowTLS cannot relay UDP). Off: those configs connect without the plugin, as before.'**
  String get emberSettingsServesShadowsocksConfigsWhose;

  /// No description provided for @emberSettingsServesSshConfigsThrough.
  ///
  /// In en, this message translates to:
  /// **'Serves ssh:// configs through the sidecar (TCP only). Off: an SSH config refuses in plain words'**
  String get emberSettingsServesSshConfigsThrough;

  /// No description provided for @emberSettingsServesSudokuProfilesThrough.
  ///
  /// In en, this message translates to:
  /// **'Serves Sudoku profiles through the bundled Sudoku engine. Sudoku exists only in Hiddify\'s sing-box fork, so it rides its own engine binary. Off: a Sudoku profile will not connect.'**
  String get emberSettingsServesSudokuProfilesThrough;

  /// No description provided for @emberSettingsSessionDataBudget.
  ///
  /// In en, this message translates to:
  /// **'Session data budget'**
  String get emberSettingsSessionDataBudget;

  /// No description provided for @emberSettingsSetUpEncryptedBackup.
  ///
  /// In en, this message translates to:
  /// **'Set up — encrypted backup in your own gist'**
  String get emberSettingsSetUpEncryptedBackup;

  /// No description provided for @emberSettingsSetUpThePanel.
  ///
  /// In en, this message translates to:
  /// **'Set up the panel connection'**
  String get emberSettingsSetUpThePanel;

  /// No description provided for @emberSettingsSettings.
  ///
  /// In en, this message translates to:
  /// **'{name} settings'**
  String emberSettingsSettings(String name);

  /// No description provided for @emberSettingsSettingsAreKeptOnly.
  ///
  /// In en, this message translates to:
  /// **'Settings are kept only until the app closes. ({saveError})'**
  String emberSettingsSettingsAreKeptOnly(String saveError);

  /// No description provided for @emberSettingsSettingsNotSaving.
  ///
  /// In en, this message translates to:
  /// **'Settings not saving'**
  String get emberSettingsSettingsNotSaving;

  /// No description provided for @emberSettingsSettingsProtected.
  ///
  /// In en, this message translates to:
  /// **'Settings protected'**
  String get emberSettingsSettingsProtected;

  /// No description provided for @emberSettingsSettingsRecovered.
  ///
  /// In en, this message translates to:
  /// **'Settings recovered'**
  String get emberSettingsSettingsRecovered;

  /// No description provided for @emberSettingsShadowtlsFrontingShadowsocks.
  ///
  /// In en, this message translates to:
  /// **'ShadowTLS fronting (Shadowsocks)'**
  String get emberSettingsShadowtlsFrontingShadowsocks;

  /// No description provided for @emberSettingsShare.
  ///
  /// In en, this message translates to:
  /// **'Share'**
  String get emberSettingsShare;

  /// No description provided for @emberSettingsShareOnLocalNetwork.
  ///
  /// In en, this message translates to:
  /// **'Share on local network'**
  String get emberSettingsShareOnLocalNetwork;

  /// No description provided for @emberSettingsShowLess.
  ///
  /// In en, this message translates to:
  /// **'Show less'**
  String get emberSettingsShowLess;

  /// No description provided for @emberSettingsShowMore.
  ///
  /// In en, this message translates to:
  /// **'Show more'**
  String get emberSettingsShowMore;

  /// No description provided for @emberSettingsSidecarFaultIsolation.
  ///
  /// In en, this message translates to:
  /// **'Sidecar fault isolation'**
  String get emberSettingsSidecarFaultIsolation;

  /// No description provided for @emberSettingsSmartDialRacing.
  ///
  /// In en, this message translates to:
  /// **'Smart dial racing'**
  String get emberSettingsSmartDialRacing;

  /// No description provided for @emberSettingsSmartGroupRules.
  ///
  /// In en, this message translates to:
  /// **'Smart group rules'**
  String get emberSettingsSmartGroupRules;

  /// No description provided for @emberSettingsSmartGroups.
  ///
  /// In en, this message translates to:
  /// **'Smart groups'**
  String get emberSettingsSmartGroups;

  /// No description provided for @emberSettingsSniSpoofingRules.
  ///
  /// In en, this message translates to:
  /// **'SNI spoofing rules'**
  String get emberSettingsSniSpoofingRules;

  /// No description provided for @emberSettingsSniSpoofingSingBox.
  ///
  /// In en, this message translates to:
  /// **'SNI spoofing (sing-box engine)'**
  String get emberSettingsSniSpoofingSingBox;

  /// No description provided for @emberSettingsSniffHttp.
  ///
  /// In en, this message translates to:
  /// **'Sniff HTTP'**
  String get emberSettingsSniffHttp;

  /// No description provided for @emberSettingsSniffQuic.
  ///
  /// In en, this message translates to:
  /// **'Sniff QUIC'**
  String get emberSettingsSniffQuic;

  /// No description provided for @emberSettingsSniffTls.
  ///
  /// In en, this message translates to:
  /// **'Sniff TLS'**
  String get emberSettingsSniffTls;

  /// No description provided for @emberSettingsSniffGuard.
  ///
  /// In en, this message translates to:
  /// **'Sniff guard'**
  String get emberSettingsSniffGuard;

  /// No description provided for @emberSettingsSniffGuardCaption.
  ///
  /// In en, this message translates to:
  /// **'Hide the first TLS and QUIC handshake packet from relays that redirect by SNI, learning per path which relays need it; off by default'**
  String get emberSettingsSniffGuardCaption;

  /// No description provided for @emberSettingsSniffGuardRememberRelays.
  ///
  /// In en, this message translates to:
  /// **'Remember guarded relays'**
  String get emberSettingsSniffGuardRememberRelays;

  /// No description provided for @emberSettingsSniffGuardRememberCaption.
  ///
  /// In en, this message translates to:
  /// **'Keep the learned list of guarded relays across restarts; off by default'**
  String get emberSettingsSniffGuardRememberCaption;

  /// No description provided for @emberSettingsSniffGuardMaskedSniOnly.
  ///
  /// In en, this message translates to:
  /// **'Only masked-SNI profiles'**
  String get emberSettingsSniffGuardMaskedSniOnly;

  /// No description provided for @emberSettingsSniffGuardMaskedSniOnlyCaption.
  ///
  /// In en, this message translates to:
  /// **'Apply the guard only to profiles whose SNI is set and differs from the server address; on by default'**
  String get emberSettingsSniffGuardMaskedSniOnlyCaption;

  /// No description provided for @emberSettingsSpeedInNotification.
  ///
  /// In en, this message translates to:
  /// **'Speed in notification'**
  String get emberSettingsSpeedInNotification;

  /// No description provided for @emberSettingsSplitLengthInBytes.
  ///
  /// In en, this message translates to:
  /// **'Split length in bytes'**
  String get emberSettingsSplitLengthInBytes;

  /// No description provided for @emberSettingsSplitsTheTlsHello.
  ///
  /// In en, this message translates to:
  /// **'Splits the TLS hello across fragments on handshakes the sing-box engine terminates (TUIC, AnyTLS, Snell, Naive and diverted configs). Off: those hellos travel whole, as before.'**
  String get emberSettingsSplitsTheTlsHello;

  /// No description provided for @emberSettingsSshEngine.
  ///
  /// In en, this message translates to:
  /// **'SSH engine'**
  String get emberSettingsSshEngine;

  /// No description provided for @emberSettingsStableTheLatestFinished.
  ///
  /// In en, this message translates to:
  /// **'Stable — the latest finished release'**
  String get emberSettingsStableTheLatestFinished;

  /// No description provided for @emberSettingsStagedChecksWithThe.
  ///
  /// In en, this message translates to:
  /// **'Staged checks with the remedy for the first failed step'**
  String get emberSettingsStagedChecksWithThe;

  /// No description provided for @emberSettingsStallFailover.
  ///
  /// In en, this message translates to:
  /// **'Stall failover'**
  String get emberSettingsStallFailover;

  /// No description provided for @emberSettingsStallFailoverWindow.
  ///
  /// In en, this message translates to:
  /// **'Stall failover window'**
  String get emberSettingsStallFailoverWindow;

  /// No description provided for @emberSettingsStallFailoverWindowSeconds.
  ///
  /// In en, this message translates to:
  /// **'Stall failover window (seconds)'**
  String get emberSettingsStallFailoverWindowSeconds;

  /// No description provided for @emberSettingsStallWatchdog.
  ///
  /// In en, this message translates to:
  /// **'Stall watchdog'**
  String get emberSettingsStallWatchdog;

  /// No description provided for @emberSettingsStopVpnWhenThe.
  ///
  /// In en, this message translates to:
  /// **'Stop VPN when the screen turns off'**
  String get emberSettingsStopVpnWhenThe;

  /// No description provided for @emberSettingsStunNatTest.
  ///
  /// In en, this message translates to:
  /// **'STUN / NAT test'**
  String get emberSettingsStunNatTest;

  /// No description provided for @emberSettingsSubscriptionRefresh.
  ///
  /// In en, this message translates to:
  /// **'Subscription refresh'**
  String get emberSettingsSubscriptionRefresh;

  /// No description provided for @emberSettingsSubscriptionRefreshesTheApp.
  ///
  /// In en, this message translates to:
  /// **'Subscription refreshes, the app update check and RegionHop panel calls ride the running tunnel instead of the open network'**
  String get emberSettingsSubscriptionRefreshesTheApp;

  /// No description provided for @emberSettingsSubscriptionsInside.
  ///
  /// In en, this message translates to:
  /// **'Subscriptions inside'**
  String get emberSettingsSubscriptionsInside;

  /// No description provided for @emberSettingsSudokuHiddifyEngine.
  ///
  /// In en, this message translates to:
  /// **'Sudoku (Hiddify engine)'**
  String get emberSettingsSudokuHiddifyEngine;

  /// No description provided for @emberSettingsSweepCutThreshold.
  ///
  /// In en, this message translates to:
  /// **'Sweep cut threshold'**
  String get emberSettingsSweepCutThreshold;

  /// No description provided for @emberSettingsSweepCutThresholdSweeps.
  ///
  /// In en, this message translates to:
  /// **'Sweep cut threshold (sweeps)'**
  String get emberSettingsSweepCutThresholdSweeps;

  /// No description provided for @emberSettingsSweepsADelayTest.
  ///
  /// In en, this message translates to:
  /// **'Sweeps a delay test over every config (hourly while on); configs that keep not answering are cut to the quarantine list — restorable, never deleted'**
  String get emberSettingsSweepsADelayTest;

  /// No description provided for @emberSettingsSyncViaGithub.
  ///
  /// In en, this message translates to:
  /// **'Sync via GitHub'**
  String get emberSettingsSyncViaGithub;

  /// No description provided for @emberSettingsGroupPingParallelism.
  ///
  /// In en, this message translates to:
  /// **'Group ping parallelism'**
  String get emberSettingsGroupPingParallelism;

  /// No description provided for @emberSettingsTestWhichEvasionStrategy.
  ///
  /// In en, this message translates to:
  /// **'Test which evasion strategy carries traffic on this network, remember the winner per network, and dial it first there'**
  String get emberSettingsTestWhichEvasionStrategy;

  /// No description provided for @emberSettingsText.
  ///
  /// In en, this message translates to:
  /// **'{restoreOk} {value}{value2}'**
  String emberSettingsText(String restoreOk, String value, String value2);

  /// No description provided for @emberSettingsThatIsNotAn.
  ///
  /// In en, this message translates to:
  /// **'That is not an http(s) URL.'**
  String get emberSettingsThatIsNotAn;

  /// No description provided for @emberSettingsTheAssistantMayAlso.
  ///
  /// In en, this message translates to:
  /// **'The assistant may also act on what it finds (for example switch the exit) — off, it only reports'**
  String get emberSettingsTheAssistantMayAlso;

  /// No description provided for @emberSettingsTheAssistantMayRun.
  ///
  /// In en, this message translates to:
  /// **'The assistant may run read-only diagnostics (DNS, TCP, TLS and exit checks)'**
  String get emberSettingsTheAssistantMayRun;

  /// No description provided for @emberSettingsTheBackupCouldNot.
  ///
  /// In en, this message translates to:
  /// **'The backup could not be created.'**
  String get emberSettingsTheBackupCouldNot;

  /// No description provided for @emberSettingsTheConnectionModeDid.
  ///
  /// In en, this message translates to:
  /// **'The connection mode did not change: {value}'**
  String emberSettingsTheConnectionModeDid(String value);

  /// No description provided for @emberSettingsTheCoreDidNot.
  ///
  /// In en, this message translates to:
  /// **'The core did not accept that change: {value}'**
  String emberSettingsTheCoreDidNot(String value);

  /// No description provided for @emberSettingsTheCoreReResolves.
  ///
  /// In en, this message translates to:
  /// **'The core re-resolves every name instead of serving its cache'**
  String get emberSettingsTheCoreReResolves;

  /// No description provided for @emberSettingsTheFileIsStill.
  ///
  /// In en, this message translates to:
  /// **'The file is still there, so Ember is not overwriting it — your settings are safe, but changes will not be saved until the app restarts and can read the file.'**
  String get emberSettingsTheFileIsStill;

  /// No description provided for @emberSettingsTheFragmentLengthAnd.
  ///
  /// In en, this message translates to:
  /// **'The fragment length and interval above become ranges (half to double); the core picks a fresh cut per connection. Off: the fixed values are used, as before.'**
  String get emberSettingsTheFragmentLengthAnd;

  /// No description provided for @emberSettingsTheGuardianPassIs.
  ///
  /// In en, this message translates to:
  /// **'The Guardian pass is ready'**
  String get emberSettingsTheGuardianPassIs;

  /// No description provided for @emberSettingsTheGuidedConnectionCheck.
  ///
  /// In en, this message translates to:
  /// **'The guided connection check also asks two public STUN servers for the mapped address through a throwaway core and classifies the NAT (cone, symmetric, or UDP-blocked)'**
  String get emberSettingsTheGuidedConnectionCheck;

  /// No description provided for @emberSettingsTheLocalSocksAnd.
  ///
  /// In en, this message translates to:
  /// **'The local SOCKS and HTTP proxies ask for a username and password. The LAN sharing login above stays separate.'**
  String get emberSettingsTheLocalSocksAnd;

  /// No description provided for @emberSettingsTheLogsPageOffers.
  ///
  /// In en, this message translates to:
  /// **'The Logs page offers a row that serves the problem report (never raw logs) on this network behind a one-time QR code, only while its dialog is open'**
  String get emberSettingsTheLogsPageOffers;

  /// No description provided for @emberSettingsTheNotificationSettingDid.
  ///
  /// In en, this message translates to:
  /// **'The notification setting did not change'**
  String get emberSettingsTheNotificationSettingDid;

  /// No description provided for @emberSettingsThePassCouldNot.
  ///
  /// In en, this message translates to:
  /// **'The pass could not be fetched'**
  String get emberSettingsThePassCouldNot;

  /// No description provided for @emberSettingsTheRuleSetCould.
  ///
  /// In en, this message translates to:
  /// **'The rule-set could not be imported: {value}'**
  String emberSettingsTheRuleSetCould(String value);

  /// No description provided for @emberSettingsTheRuleSetServer.
  ///
  /// In en, this message translates to:
  /// **'The rule-set server answered HTTP {statusCode}.'**
  String emberSettingsTheRuleSetServer(String statusCode);

  /// No description provided for @emberSettingsTheWarpPageOffers.
  ///
  /// In en, this message translates to:
  /// **'The WARP page offers a Quick start button that registers both WARP slots, scans their endpoints and pins the winners in one go'**
  String get emberSettingsTheWarpPageOffers;

  /// No description provided for @emberSettingsTheseSectionsCouldNot.
  ///
  /// In en, this message translates to:
  /// **'{restoreOk} These sections could not be applied: {value}.'**
  String emberSettingsTheseSectionsCouldNot(String restoreOk, String value);

  /// No description provided for @emberSettingsThisGroupConnectsIn.
  ///
  /// In en, this message translates to:
  /// **'This group connects in list order — the first listed member that connects is used — and a running session moves back to an earlier member when it recovers'**
  String get emberSettingsThisGroupConnectsIn;

  /// No description provided for @emberSettingsTlsFragmentationSingBox.
  ///
  /// In en, this message translates to:
  /// **'TLS fragmentation (sing-box engine)'**
  String get emberSettingsTlsFragmentationSingBox;

  /// No description provided for @emberSettingsTodayu2019sProblemReport.
  ///
  /// In en, this message translates to:
  /// **'Today’s problem report'**
  String get emberSettingsTodayu2019sProblemReport;

  /// No description provided for @emberSettingsTrafficChart.
  ///
  /// In en, this message translates to:
  /// **'Traffic chart'**
  String get emberSettingsTrafficChart;

  /// No description provided for @emberSettingsTrafficGroups.
  ///
  /// In en, this message translates to:
  /// **'Traffic & groups'**
  String get emberSettingsTrafficGroups;

  /// No description provided for @emberSettingsTrafficHistory.
  ///
  /// In en, this message translates to:
  /// **'Traffic history'**
  String get emberSettingsTrafficHistory;

  /// No description provided for @emberSettingsTransferToAnotherDevice.
  ///
  /// In en, this message translates to:
  /// **'Transfer to another device'**
  String get emberSettingsTransferToAnotherDevice;

  /// No description provided for @emberSettingsTriesBeforeGivingUp.
  ///
  /// In en, this message translates to:
  /// **'Tries before giving up and waiting for you'**
  String get emberSettingsTriesBeforeGivingUp;

  /// No description provided for @emberSettingsTunnelBridge.
  ///
  /// In en, this message translates to:
  /// **'Tunnel bridge'**
  String get emberSettingsTunnelBridge;

  /// No description provided for @emberSettingsTunnelMtu.
  ///
  /// In en, this message translates to:
  /// **'Tunnel MTU'**
  String get emberSettingsTunnelMtu;

  /// No description provided for @emberSettingsUdpNotice.
  ///
  /// In en, this message translates to:
  /// **'UDP notice'**
  String get emberSettingsUdpNotice;

  /// No description provided for @emberSettingsUnnamedRule.
  ///
  /// In en, this message translates to:
  /// **'Unnamed rule'**
  String get emberSettingsUnnamedRule;

  /// No description provided for @emberSettingsUpdateChannel.
  ///
  /// In en, this message translates to:
  /// **'Update channel'**
  String get emberSettingsUpdateChannel;

  /// No description provided for @emberSettingsUseADifferentRouting.
  ///
  /// In en, this message translates to:
  /// **'Use a different routing preset on Wi-Fi and on mobile data'**
  String get emberSettingsUseADifferentRouting;

  /// No description provided for @emberSettingsUseAllPeersOf.
  ///
  /// In en, this message translates to:
  /// **'Use all peers of a WireGuard config'**
  String get emberSettingsUseAllPeersOf;

  /// No description provided for @emberSettingsUsedOnlyWhenThe.
  ///
  /// In en, this message translates to:
  /// **'Used only when the main resolver fails'**
  String get emberSettingsUsedOnlyWhenThe;

  /// No description provided for @emberSettingsV4Only.
  ///
  /// In en, this message translates to:
  /// **'V4 only'**
  String get emberSettingsV4Only;

  /// No description provided for @emberSettingsV6First.
  ///
  /// In en, this message translates to:
  /// **'V6 first'**
  String get emberSettingsV6First;

  /// No description provided for @emberSettingsV6Only.
  ///
  /// In en, this message translates to:
  /// **'V6 only'**
  String get emberSettingsV6Only;

  /// No description provided for @emberSettingsVisualRuleBuilder.
  ///
  /// In en, this message translates to:
  /// **'Visual rule builder'**
  String get emberSettingsVisualRuleBuilder;

  /// No description provided for @emberSettingsVisualRules.
  ///
  /// In en, this message translates to:
  /// **'Visual rules'**
  String get emberSettingsVisualRules;

  /// No description provided for @emberSettingsWaitBetweenTheDrop.
  ///
  /// In en, this message translates to:
  /// **'Wait between the drop and the next try'**
  String get emberSettingsWaitBetweenTheDrop;

  /// No description provided for @emberSettingsWarmLatencyTest.
  ///
  /// In en, this message translates to:
  /// **'Warm latency test'**
  String get emberSettingsWarmLatencyTest;

  /// No description provided for @emberSettingsWarnWhenAnApp.
  ///
  /// In en, this message translates to:
  /// **'Warn when an app is picked that cannot use the tunnel’s UDP'**
  String get emberSettingsWarnWhenAnApp;

  /// No description provided for @emberSettingsWarpDeepSearch.
  ///
  /// In en, this message translates to:
  /// **'WARP deep search'**
  String get emberSettingsWarpDeepSearch;

  /// No description provided for @emberSettingsWarpPerNetworkLearning.
  ///
  /// In en, this message translates to:
  /// **'WARP per-network learning'**
  String get emberSettingsWarpPerNetworkLearning;

  /// No description provided for @emberSettingsWarpQuickStart.
  ///
  /// In en, this message translates to:
  /// **'WARP quick start'**
  String get emberSettingsWarpQuickStart;

  /// No description provided for @emberSettingsWhatEachConfigMoved.
  ///
  /// In en, this message translates to:
  /// **'What each config moved, by the hour'**
  String get emberSettingsWhatEachConfigMoved;

  /// No description provided for @emberSettingsWhatNeverTravelsIn.
  ///
  /// In en, this message translates to:
  /// **'What never travels in this backup: OpenVPN usernames and passwords (they stay in this device\'s own vault), your Mozilla account, pass and core settings, Aether identity and scan results, the Lantern server list, the selected OpenVPN profile, traffic history, the battery log and the GitHub token.'**
  String get emberSettingsWhatNeverTravelsIn;

  /// No description provided for @emberSettingsWhatTheOutsideWorld.
  ///
  /// In en, this message translates to:
  /// **'What the outside world sees while you are connected'**
  String get emberSettingsWhatTheOutsideWorld;

  /// No description provided for @emberSettingsWhenAConfFile.
  ///
  /// In en, this message translates to:
  /// **'When a .conf file has several peers, connect with every peer in it'**
  String get emberSettingsWhenAConfFile;

  /// No description provided for @emberSettingsWhenAMozillaSign.
  ///
  /// In en, this message translates to:
  /// **'When a Mozilla sign-in is refused, offer signing in with the browser on the failure screen'**
  String get emberSettingsWhenAMozillaSign;

  /// No description provided for @emberSettingsWhenNothingHasProven.
  ///
  /// In en, this message translates to:
  /// **'When nothing has proven itself on this network yet, a connect first races up to four connection methods (shapes and Lab candidates) through test cores and dials the first that answers and holds; Zapret and sidecar methods never race'**
  String get emberSettingsWhenNothingHasProven;

  /// No description provided for @emberSettingsWhichPacketsToSplit.
  ///
  /// In en, this message translates to:
  /// **'Which packets to split'**
  String get emberSettingsWhichPacketsToSplit;

  /// No description provided for @emberSettingsWhileOnADropped.
  ///
  /// In en, this message translates to:
  /// **'While on, a dropped or failed tunnel blocks all traffic until it reconnects or you disconnect. This covers every engine: V2Ray/WARP, Psiphon, Lantern, OpenVPN, Mozilla, AmneziaWG and URnetwork.'**
  String get emberSettingsWhileOnADropped;

  /// No description provided for @emberSettingsWhitelistSniScan.
  ///
  /// In en, this message translates to:
  /// **'Whitelist SNI scan'**
  String get emberSettingsWhitelistSniScan;

  /// No description provided for @emberSettingsYourOwnJsonMerged.
  ///
  /// In en, this message translates to:
  /// **'Your own JSON, merged into the tunnel config last. Maps merge, lists are added, other values replace. Applies at next connect.'**
  String get emberSettingsYourOwnJsonMerged;

  /// No description provided for @emberSettingsYourOwnServeru2019sPsiphon.
  ///
  /// In en, this message translates to:
  /// **'Your own server’s Psiphon exits, managed from its panel and reached through authenticated relays on the same box. Off: the app never contacts the panel.'**
  String get emberSettingsYourOwnServeru2019sPsiphon;

  /// No description provided for @emberSettingsYourSettingsFileCould.
  ///
  /// In en, this message translates to:
  /// **'Your settings file could not be read'**
  String get emberSettingsYourSettingsFileCould;

  /// No description provided for @emberSettingsYourSettingsFileWas.
  ///
  /// In en, this message translates to:
  /// **'Your settings file was damaged'**
  String get emberSettingsYourSettingsFileWas;

  /// No description provided for @emberShellAccount.
  ///
  /// In en, this message translates to:
  /// **'Account'**
  String get emberShellAccount;

  /// No description provided for @emberShellActiveConfig.
  ///
  /// In en, this message translates to:
  /// **'ACTIVE CONFIG'**
  String get emberShellActiveConfig;

  /// No description provided for @emberShellAnActionQueuedBehind.
  ///
  /// In en, this message translates to:
  /// **'An action queued behind the lock was skipped — the config you opened comes first.'**
  String get emberShellAnActionQueuedBehind;

  /// No description provided for @emberShellBack.
  ///
  /// In en, this message translates to:
  /// **'BACK'**
  String get emberShellBack;

  /// No description provided for @emberShellBestAvailable.
  ///
  /// In en, this message translates to:
  /// **'Best Available'**
  String get emberShellBestAvailable;

  /// No description provided for @emberShellBootstrapFailed.
  ///
  /// In en, this message translates to:
  /// **'Bootstrap failed'**
  String get emberShellBootstrapFailed;

  /// No description provided for @emberShellCancel.
  ///
  /// In en, this message translates to:
  /// **'Cancel'**
  String get emberShellCancel;

  /// No description provided for @emberShellConnectedNotAnswering.
  ///
  /// In en, this message translates to:
  /// **'Connected — not answering'**
  String get emberShellConnectedNotAnswering;

  /// No description provided for @emberShellConnectedVia.
  ///
  /// In en, this message translates to:
  /// **'Connected via {value}'**
  String emberShellConnectedVia(String value);

  /// No description provided for @emberShellEngineSwitchRestartsTunnel.
  ///
  /// In en, this message translates to:
  /// **'Switching engines is a full restart — the current tunnel stops and the new engine connects from scratch.'**
  String get emberShellEngineSwitchRestartsTunnel;

  /// No description provided for @emberShellConnectedViaLantern.
  ///
  /// In en, this message translates to:
  /// **'Connected via Lantern'**
  String get emberShellConnectedViaLantern;

  /// No description provided for @emberShellConnectedViaOpenvpn.
  ///
  /// In en, this message translates to:
  /// **'Connected via OpenVPN'**
  String get emberShellConnectedViaOpenvpn;

  /// No description provided for @emberShellConnectedViaPsiphon.
  ///
  /// In en, this message translates to:
  /// **'Connected via Psiphon'**
  String get emberShellConnectedViaPsiphon;

  /// No description provided for @emberShellConnectedViaUrnetwork.
  ///
  /// In en, this message translates to:
  /// **'Connected via URnetwork'**
  String get emberShellConnectedViaUrnetwork;

  /// No description provided for @emberShellCouldNotDownloadThat.
  ///
  /// In en, this message translates to:
  /// **'Could not download that OpenVPN profile'**
  String get emberShellCouldNotDownloadThat;

  /// No description provided for @emberShellDataBudgetOfMb.
  ///
  /// In en, this message translates to:
  /// **'Data budget: {fmtBytes} of {latDigits} MB used this session'**
  String emberShellDataBudgetOfMb(String fmtBytes, String latDigits);

  /// No description provided for @emberShellDataBudgetReachedDisconnecting.
  ///
  /// In en, this message translates to:
  /// **'Data budget reached — disconnecting.'**
  String get emberShellDataBudgetReachedDisconnecting;

  /// No description provided for @emberShellEmber.
  ///
  /// In en, this message translates to:
  /// **'EMBER'**
  String get emberShellEmber;

  /// No description provided for @emberShellEmergencyConnect.
  ///
  /// In en, this message translates to:
  /// **'Emergency connect'**
  String get emberShellEmergencyConnect;

  /// No description provided for @emberShellEmergencyConnectNeedsEvery.
  ///
  /// In en, this message translates to:
  /// **'Emergency connect needs every engine off — disconnect the running one first.'**
  String get emberShellEmergencyConnectNeedsEvery;

  /// No description provided for @emberShellExit.
  ///
  /// In en, this message translates to:
  /// **'EXIT • {regionName}'**
  String emberShellExit(String regionName);

  /// No description provided for @emberShellExit2.
  ///
  /// In en, this message translates to:
  /// **'EXIT • {value}'**
  String emberShellExit2(String value);

  /// No description provided for @emberShellExitIp.
  ///
  /// In en, this message translates to:
  /// **'EXIT IP'**
  String get emberShellExitIp;

  /// No description provided for @emberShellExitRegion.
  ///
  /// In en, this message translates to:
  /// **'EXIT REGION'**
  String get emberShellExitRegion;

  /// No description provided for @emberShellFallbackChainConnectedVia.
  ///
  /// In en, this message translates to:
  /// **'Fallback chain: connected via {_engineLabel}'**
  String emberShellFallbackChainConnectedVia(String _engineLabel);

  /// No description provided for @emberShellFallbackChainEveryEngine.
  ///
  /// In en, this message translates to:
  /// **'Fallback chain: every engine failed on this network'**
  String get emberShellFallbackChainEveryEngine;

  /// No description provided for @emberShellFallbackChainTryingOf.
  ///
  /// In en, this message translates to:
  /// **'Fallback chain: trying {_engineLabel} ({latDigits} of {latDigits2}) — {value}'**
  String emberShellFallbackChainTryingOf(
    String _engineLabel,
    String latDigits,
    String latDigits2,
    String value,
  );

  /// No description provided for @emberShellHomeIran.
  ///
  /// In en, this message translates to:
  /// **'HOME • IRAN'**
  String get emberShellHomeIran;

  /// No description provided for @emberShellImportedProfile.
  ///
  /// In en, this message translates to:
  /// **'Imported profile'**
  String get emberShellImportedProfile;

  /// No description provided for @emberShellLastTestMs.
  ///
  /// In en, this message translates to:
  /// **'LAST TEST {latDigits}ms • {value}'**
  String emberShellLastTestMs(String latDigits, String value);

  /// No description provided for @emberShellLatencyMsMozilla.
  ///
  /// In en, this message translates to:
  /// **'LATENCY {latDigits}ms • MOZILLA'**
  String emberShellLatencyMsMozilla(String latDigits);

  /// No description provided for @emberShellMasque.
  ///
  /// In en, this message translates to:
  /// **'MASQUE • {value}'**
  String emberShellMasque(String value);

  /// No description provided for @emberShellMozillaPassRefreshedBefore.
  ///
  /// In en, this message translates to:
  /// **'Mozilla pass refreshed before connecting — the stored pass was close to expiry.'**
  String get emberShellMozillaPassRefreshedBefore;

  /// No description provided for @emberShellNoEngineConnectedCheck.
  ///
  /// In en, this message translates to:
  /// **'No engine connected — check your configs and the network.'**
  String get emberShellNoEngineConnectedCheck;

  /// No description provided for @emberShellNoInternetConnection.
  ///
  /// In en, this message translates to:
  /// **'No internet connection'**
  String get emberShellNoInternetConnection;

  /// No description provided for @emberShellNoOtherServerIn.
  ///
  /// In en, this message translates to:
  /// **'No other server in this group'**
  String get emberShellNoOtherServerIn;

  /// No description provided for @emberShellNoPeerOfThis.
  ///
  /// In en, this message translates to:
  /// **'No peer of this config carried traffic'**
  String get emberShellNoPeerOfThis;

  /// No description provided for @emberShellNotConnected.
  ///
  /// In en, this message translates to:
  /// **'Not connected'**
  String get emberShellNotConnected;

  /// No description provided for @emberShellNotProtected.
  ///
  /// In en, this message translates to:
  /// **'NOT PROTECTED'**
  String get emberShellNotProtected;

  /// No description provided for @emberShellOk.
  ///
  /// In en, this message translates to:
  /// **'OK'**
  String get emberShellOk;

  /// No description provided for @emberShellPause.
  ///
  /// In en, this message translates to:
  /// **'Pause'**
  String get emberShellPause;

  /// No description provided for @emberShellPauseConnection.
  ///
  /// In en, this message translates to:
  /// **'Pause connection'**
  String get emberShellPauseConnection;

  /// No description provided for @emberShellPauseFor15Minutes.
  ///
  /// In en, this message translates to:
  /// **'Pause for 15 minutes'**
  String get emberShellPauseFor15Minutes;

  /// No description provided for @emberShellPauseFor1Hour.
  ///
  /// In en, this message translates to:
  /// **'Pause for 1 hour'**
  String get emberShellPauseFor1Hour;

  /// No description provided for @emberShellPauseFor30Minutes.
  ///
  /// In en, this message translates to:
  /// **'Pause for 30 minutes'**
  String get emberShellPauseFor30Minutes;

  /// No description provided for @emberShellPauseFor5Minutes.
  ///
  /// In en, this message translates to:
  /// **'Pause for 5 minutes'**
  String get emberShellPauseFor5Minutes;

  /// No description provided for @emberShellPausedResumesIn.
  ///
  /// In en, this message translates to:
  /// **'Paused · resumes in {_pauseCountdown}'**
  String emberShellPausedResumesIn(String _pauseCountdown);

  /// No description provided for @emberShellPossibleInterference.
  ///
  /// In en, this message translates to:
  /// **'Possible interference'**
  String get emberShellPossibleInterference;

  /// No description provided for @emberShellResumeNow.
  ///
  /// In en, this message translates to:
  /// **'Resume now'**
  String get emberShellResumeNow;

  /// No description provided for @emberShellSelectAWireguardConfig.
  ///
  /// In en, this message translates to:
  /// **'Select a WireGuard config first'**
  String get emberShellSelectAWireguardConfig;

  /// No description provided for @emberShellServerSwitchingIsNot.
  ///
  /// In en, this message translates to:
  /// **'Server switching is not available for this session'**
  String get emberShellServerSwitchingIsNot;

  /// No description provided for @emberShellSshIsOffEnable.
  ///
  /// In en, this message translates to:
  /// **'SSH is off — enable it in Settings to connect this profile.'**
  String get emberShellSshIsOffEnable;

  /// No description provided for @emberShellSudokuIsOffEnable.
  ///
  /// In en, this message translates to:
  /// **'Sudoku is off — enable it in Settings to connect this profile.'**
  String get emberShellSudokuIsOffEnable;

  /// No description provided for @emberShellThatLinkIsNot.
  ///
  /// In en, this message translates to:
  /// **'That link is not an OpenVPN profile link'**
  String get emberShellThatLinkIsNot;

  /// No description provided for @emberShellTheDataBudgetCannot.
  ///
  /// In en, this message translates to:
  /// **'The data budget cannot be measured on {value} — the cap will not apply to this session.'**
  String emberShellTheDataBudgetCannot(String value);

  /// No description provided for @emberShellTheZapretDesyncProxy.
  ///
  /// In en, this message translates to:
  /// **'The Zapret desync proxy could not start — this connection needs it (a DPI Lab strategy won on this network).'**
  String get emberShellTheZapretDesyncProxy;

  /// No description provided for @emberShellThisConfigIsQuarantined.
  ///
  /// In en, this message translates to:
  /// **'This config is quarantined — restore it from the quarantine list in Settings to connect it again.'**
  String get emberShellThisConfigIsQuarantined;

  /// No description provided for @emberShellThisConfigUsesThe.
  ///
  /// In en, this message translates to:
  /// **'This config uses the network gateway as its server address, but this network has no default gateway.'**
  String get emberShellThisConfigUsesThe;

  /// No description provided for @emberShellThisFailureLooksLike.
  ///
  /// In en, this message translates to:
  /// **'This failure looks like blocking — another engine may pass.'**
  String get emberShellThisFailureLooksLike;

  /// No description provided for @emberShellTryingPsiphonIsSkipped.
  ///
  /// In en, this message translates to:
  /// **'Trying {value}…\nPsiphon is skipped — its connection work is parked.'**
  String emberShellTryingPsiphonIsSkipped(String value);

  /// No description provided for @emberShellUnknownMode.
  ///
  /// In en, this message translates to:
  /// **'unknown mode {mode}'**
  String emberShellUnknownMode(String mode);

  /// No description provided for @emberShellDisconnect.
  ///
  /// In en, this message translates to:
  /// **'DISCONNECT'**
  String get emberShellDisconnect;

  /// No description provided for @emberSettingsAnAutomaticReconnectReuses.
  ///
  /// In en, this message translates to:
  /// **'An automatic reconnect reuses the tunnel interface instead of tearing it down and building a new one'**
  String get emberSettingsAnAutomaticReconnectReuses;

  /// No description provided for @emberSettingsDirectAll.
  ///
  /// In en, this message translates to:
  /// **'Direct all'**
  String get emberSettingsDirectAll;

  /// No description provided for @emberSettingsParallelMethodRacing.
  ///
  /// In en, this message translates to:
  /// **'Parallel method racing'**
  String get emberSettingsParallelMethodRacing;

  /// No description provided for @emberSettingsWarpAndMasqueConnects.
  ///
  /// In en, this message translates to:
  /// **'WARP and MASQUE connects remember which parameters worked on each network and try them first there. Off: every connect starts from the stored settings, as before.'**
  String get emberSettingsWarpAndMasqueConnects;

  /// No description provided for @emberSettingsWhenAWarpOr.
  ///
  /// In en, this message translates to:
  /// **'When a WARP or MASQUE search finds no working endpoint, offer a longer, deeper search. Off: a failed search just reports the failure.'**
  String get emberSettingsWhenAWarpOr;

  /// No description provided for @emberSettingsWhenTheDownlinkStops.
  ///
  /// In en, this message translates to:
  /// **'When the downlink stops moving, move the session to the next config in its group instead of only changing shape'**
  String get emberSettingsWhenTheDownlinkStops;

  /// No description provided for @emberSettingsDnsDoqSuffix.
  ///
  /// In en, this message translates to:
  /// **' • DoQ is local-egress: its queries leave the device directly, not through the tunnel'**
  String get emberSettingsDnsDoqSuffix;

  /// No description provided for @emberSettingsDnsCryptSuffix.
  ///
  /// In en, this message translates to:
  /// **' • DNSCrypt runs through the app\'s local dnscrypt-proxy (127.0.0.1:20530); its signed resolver list downloads on first use'**
  String get emberSettingsDnsCryptSuffix;

  /// No description provided for @emberSettingsDnsProviderSuffix.
  ///
  /// In en, this message translates to:
  /// **' • server names resolve through the provider DNS, never the local one'**
  String get emberSettingsDnsProviderSuffix;

  /// No description provided for @emberSettingsDnsGroupPrefix.
  ///
  /// In en, this message translates to:
  /// **' → group: {members}'**
  String emberSettingsDnsGroupPrefix(String members);

  /// No description provided for @emberSettingsSkippedRules.
  ///
  /// In en, this message translates to:
  /// **'\n\nSkipped {count} rule(s):\n{list}'**
  String emberSettingsSkippedRules(String count, String list);

  /// No description provided for @emberHomeAnUnderlayTunnel.
  ///
  /// In en, this message translates to:
  /// **'an underlay tunnel'**
  String get emberHomeAnUnderlayTunnel;

  /// No description provided for @emberHomeQualityLine.
  ///
  /// In en, this message translates to:
  /// **'{value} · {value2} {value3} · {value4} — per ipwho.is{_cachedAgeSuffix}'**
  String emberHomeQualityLine(
    String value,
    String value2,
    String value3,
    String value4,
    String _cachedAgeSuffix,
  );

  /// No description provided for @emberSettingsDamagedSkippedFull.
  ///
  /// In en, this message translates to:
  /// **'{restoreOk} {skipped} damaged {value} skipped.{value2}{value3}'**
  String emberSettingsDamagedSkippedFull(
    String restoreOk,
    String skipped,
    String value,
    String value2,
    String value3,
  );

  /// No description provided for @emberSettingsEntryWas.
  ///
  /// In en, this message translates to:
  /// **'entry was'**
  String get emberSettingsEntryWas;

  /// No description provided for @emberSettingsEntriesWere.
  ///
  /// In en, this message translates to:
  /// **'entries were'**
  String get emberSettingsEntriesWere;

  /// No description provided for @emberSettingsOffSuffix.
  ///
  /// In en, this message translates to:
  /// **' · off'**
  String get emberSettingsOffSuffix;

  /// No description provided for @emberSettingsDownloadWithSize.
  ///
  /// In en, this message translates to:
  /// **'Download ({fmtBytes})'**
  String emberSettingsDownloadWithSize(String fmtBytes);

  /// No description provided for @emberShellThisEngine.
  ///
  /// In en, this message translates to:
  /// **'this engine'**
  String get emberShellThisEngine;

  /// No description provided for @emberSettingsSectionsNotApplied.
  ///
  /// In en, this message translates to:
  /// **'These sections could not be applied: {value}.'**
  String emberSettingsSectionsNotApplied(String value);

  /// No description provided for @emberProfileEditor64HexCharactersPer.
  ///
  /// In en, this message translates to:
  /// **'64 hex characters per pin, comma-separated for several — the server cert must match one'**
  String get emberProfileEditor64HexCharactersPer;

  /// No description provided for @emberProfileEditorARequestByName.
  ///
  /// In en, this message translates to:
  /// **'A request by name crossed this config — its DNS resolves inside the tunnel.'**
  String get emberProfileEditorARequestByName;

  /// No description provided for @emberProfileEditorAWireguardConfigNeeds.
  ///
  /// In en, this message translates to:
  /// **'A WireGuard config needs its private key, the peer public key and the peer endpoint.'**
  String get emberProfileEditorAWireguardConfigNeeds;

  /// No description provided for @emberProfileEditorAddressMode.
  ///
  /// In en, this message translates to:
  /// **'Address mode'**
  String get emberProfileEditorAddressMode;

  /// No description provided for @emberProfileEditorAddressTheCurrentNetwork.
  ///
  /// In en, this message translates to:
  /// **'Address: the current network\'s gateway is used, with this profile\'s port below. Warning: if this profile has a SOCKS username and password, they will be sent to that gateway host — only use this mode on networks you trust.'**
  String get emberProfileEditorAddressTheCurrentNetwork;

  /// No description provided for @emberProfileEditorAeadMethod.
  ///
  /// In en, this message translates to:
  /// **'AEAD method'**
  String get emberProfileEditorAeadMethod;

  /// No description provided for @emberProfileEditorAllowUnencrypted.
  ///
  /// In en, this message translates to:
  /// **'Allow unencrypted'**
  String get emberProfileEditorAllowUnencrypted;

  /// No description provided for @emberProfileEditorAllowedIpsApplied.
  ///
  /// In en, this message translates to:
  /// **'Allowed IPs (applied)'**
  String get emberProfileEditorAllowedIpsApplied;

  /// No description provided for @emberProfileEditorAlterId.
  ///
  /// In en, this message translates to:
  /// **'Alter ID'**
  String get emberProfileEditorAlterId;

  /// No description provided for @emberProfileEditorAlterId0None.
  ///
  /// In en, this message translates to:
  /// **'Alter ID (0 = none)'**
  String get emberProfileEditorAlterId0None;

  /// No description provided for @emberProfileEditorAnytlsConnectsThroughThe.
  ///
  /// In en, this message translates to:
  /// **'AnyTLS connects through the sing-box engine built into the app.'**
  String get emberProfileEditorAnytlsConnectsThroughThe;

  /// No description provided for @emberProfileEditorAuthKey.
  ///
  /// In en, this message translates to:
  /// **'Auth key'**
  String get emberProfileEditorAuthKey;

  /// No description provided for @emberProfileEditorAuthorityEmptyServerName.
  ///
  /// In en, this message translates to:
  /// **'Authority (empty = server name)'**
  String get emberProfileEditorAuthorityEmptyServerName;

  /// No description provided for @emberProfileEditorBbrAggressive.
  ///
  /// In en, this message translates to:
  /// **'BBR — Aggressive'**
  String get emberProfileEditorBbrAggressive;

  /// No description provided for @emberProfileEditorBbrConservative.
  ///
  /// In en, this message translates to:
  /// **'BBR — Conservative'**
  String get emberProfileEditorBbrConservative;

  /// No description provided for @emberProfileEditorBbrStandard.
  ///
  /// In en, this message translates to:
  /// **'BBR — Standard'**
  String get emberProfileEditorBbrStandard;

  /// No description provided for @emberProfileEditorCertificateCheckCannotBe.
  ///
  /// In en, this message translates to:
  /// **'Certificate check cannot be skipped — the core removed that option. To trust a specific certificate, set its SHA-256 pin above.'**
  String get emberProfileEditorCertificateCheckCannotBe;

  /// No description provided for @emberProfileEditorCertificatePinMustBe.
  ///
  /// In en, this message translates to:
  /// **'Certificate pin must be one or more SHA-256 hashes (64 hex characters each, comma-separated for several) — fix it or clear the field.'**
  String get emberProfileEditorCertificatePinMustBe;

  /// No description provided for @emberProfileEditorCertificatePinSha256.
  ///
  /// In en, this message translates to:
  /// **'Certificate pin (SHA-256; empty = off)'**
  String get emberProfileEditorCertificatePinSha256;

  /// No description provided for @emberProfileEditorCheckDns.
  ///
  /// In en, this message translates to:
  /// **'Check DNS'**
  String get emberProfileEditorCheckDns;

  /// No description provided for @emberProfileEditorCipherAutoDefault.
  ///
  /// In en, this message translates to:
  /// **'Cipher (auto = default)'**
  String get emberProfileEditorCipherAutoDefault;

  /// No description provided for @emberProfileEditorCipherSuites.
  ///
  /// In en, this message translates to:
  /// **'Cipher suites'**
  String get emberProfileEditorCipherSuites;

  /// No description provided for @emberProfileEditorCipherSuitesIanaNames.
  ///
  /// In en, this message translates to:
  /// **'Cipher suites (IANA names, colon-separated)'**
  String get emberProfileEditorCipherSuitesIanaNames;

  /// No description provided for @emberProfileEditorConfigValidationUnavailable.
  ///
  /// In en, this message translates to:
  /// **'config validation unavailable'**
  String get emberProfileEditorConfigValidationUnavailable;

  /// No description provided for @emberProfileEditorCongestionControl.
  ///
  /// In en, this message translates to:
  /// **'Congestion control'**
  String get emberProfileEditorCongestionControl;

  /// No description provided for @emberProfileEditorConnectedViaThisNode.
  ///
  /// In en, this message translates to:
  /// **'Connected via this node'**
  String get emberProfileEditorConnectedViaThisNode;

  /// No description provided for @emberProfileEditorCoreRejectedTheShaped.
  ///
  /// In en, this message translates to:
  /// **'Core rejected the shaped config: {rejection}'**
  String emberProfileEditorCoreRejectedTheShaped(String rejection);

  /// No description provided for @emberProfileEditorCustomTableAdvanced.
  ///
  /// In en, this message translates to:
  /// **'Custom table (advanced)'**
  String get emberProfileEditorCustomTableAdvanced;

  /// No description provided for @emberProfileEditorDefaultBbrStandard.
  ///
  /// In en, this message translates to:
  /// **'Default (BBR standard)'**
  String get emberProfileEditorDefaultBbrStandard;

  /// No description provided for @emberProfileEditorDefaultChacha20Poly1305.
  ///
  /// In en, this message translates to:
  /// **'Default (chacha20-poly1305)'**
  String get emberProfileEditorDefaultChacha20Poly1305;

  /// No description provided for @emberProfileEditorDefaultLegacy.
  ///
  /// In en, this message translates to:
  /// **'Default (legacy)'**
  String get emberProfileEditorDefaultLegacy;

  /// No description provided for @emberProfileEditorDefaultOn.
  ///
  /// In en, this message translates to:
  /// **'Default (on)'**
  String get emberProfileEditorDefaultOn;

  /// No description provided for @emberProfileEditorDefaultPreferEntropy.
  ///
  /// In en, this message translates to:
  /// **'Default (prefer_entropy)'**
  String get emberProfileEditorDefaultPreferEntropy;

  /// No description provided for @emberProfileEditorDialModeAppendsOne.
  ///
  /// In en, this message translates to:
  /// **'Dial mode appends one urgent byte per leading write (oob.<byte>,…; “_” leaves that write untouched). Both fields are checked by the core before they can be saved.'**
  String get emberProfileEditorDialModeAppendsOne;

  /// No description provided for @emberProfileEditorDialModeExactText.
  ///
  /// In en, this message translates to:
  /// **'Dial mode (exact text)'**
  String get emberProfileEditorDialModeExactText;

  /// No description provided for @emberProfileEditorDnsServers.
  ///
  /// In en, this message translates to:
  /// **'DNS servers'**
  String get emberProfileEditorDnsServers;

  /// No description provided for @emberProfileEditorDnsStoredWithThe.
  ///
  /// In en, this message translates to:
  /// **'DNS (stored with the config)'**
  String get emberProfileEditorDnsStoredWithThe;

  /// No description provided for @emberProfileEditorDownloadSpeed.
  ///
  /// In en, this message translates to:
  /// **'Download speed'**
  String get emberProfileEditorDownloadSpeed;

  /// No description provided for @emberProfileEditorEchConfigListFrom.
  ///
  /// In en, this message translates to:
  /// **'ECH config list (from the link’s ech parameter)'**
  String get emberProfileEditorEchConfigListFrom;

  /// No description provided for @emberProfileEditorEchConfigListHides.
  ///
  /// In en, this message translates to:
  /// **'ECH config list (hides the SNI; empty = off)'**
  String get emberProfileEditorEchConfigListHides;

  /// No description provided for @emberProfileEditorEchEncryptedClienthello.
  ///
  /// In en, this message translates to:
  /// **'ECH (encrypted ClientHello)'**
  String get emberProfileEditorEchEncryptedClienthello;

  /// No description provided for @emberProfileEditorEffectiveJson.
  ///
  /// In en, this message translates to:
  /// **'Effective JSON'**
  String get emberProfileEditorEffectiveJson;

  /// No description provided for @emberProfileEditorEmptyUsernameAndPassword.
  ///
  /// In en, this message translates to:
  /// **'Empty username and password = no authentication.'**
  String get emberProfileEditorEmptyUsernameAndPassword;

  /// No description provided for @emberProfileEditorExceptionJ1J3Are.
  ///
  /// In en, this message translates to:
  /// **'Exception: J1–J3 are NOT applied — this engine does not support them. They are kept in the profile and written back on export (other clients can use them), but a profile whose only AmneziaWG values are J1–J3 connects as plain WireGuard.'**
  String get emberProfileEditorExceptionJ1J3Are;

  /// No description provided for @emberProfileEditorFallbackEndpointsHostPort.
  ///
  /// In en, this message translates to:
  /// **'Fallback endpoints (host:port, comma-separated)'**
  String get emberProfileEditorFallbackEndpointsHostPort;

  /// No description provided for @emberProfileEditorFinalmaskJson.
  ///
  /// In en, this message translates to:
  /// **'Finalmask (JSON)'**
  String get emberProfileEditorFinalmaskJson;

  /// No description provided for @emberProfileEditorFinalmaskTransportsMkcp.
  ///
  /// In en, this message translates to:
  /// **'FinalMask transports (mKCP)'**
  String get emberProfileEditorFinalmaskTransportsMkcp;

  /// No description provided for @emberProfileEditorFingerprintUtls.
  ///
  /// In en, this message translates to:
  /// **'Fingerprint (uTLS)'**
  String get emberProfileEditorFingerprintUtls;

  /// No description provided for @emberProfileEditorFixedAddress.
  ///
  /// In en, this message translates to:
  /// **'Fixed address'**
  String get emberProfileEditorFixedAddress;

  /// No description provided for @emberProfileEditorFromThisConfigu2019sGenerated.
  ///
  /// In en, this message translates to:
  /// **'From this config’s generated core config — what the core will use, in order.'**
  String get emberProfileEditorFromThisConfigu2019sGenerated;

  /// No description provided for @emberProfileEditorH1InitPacketMagic.
  ///
  /// In en, this message translates to:
  /// **'H1 — init packet magic header'**
  String get emberProfileEditorH1InitPacketMagic;

  /// No description provided for @emberProfileEditorH2ResponsePacketMagic.
  ///
  /// In en, this message translates to:
  /// **'H2 — response packet magic header'**
  String get emberProfileEditorH2ResponsePacketMagic;

  /// No description provided for @emberProfileEditorH3UnderloadPacketMagic.
  ///
  /// In en, this message translates to:
  /// **'H3 — underload packet magic header'**
  String get emberProfileEditorH3UnderloadPacketMagic;

  /// No description provided for @emberProfileEditorH4TransportPacketMagic.
  ///
  /// In en, this message translates to:
  /// **'H4 — transport packet magic header'**
  String get emberProfileEditorH4TransportPacketMagic;

  /// No description provided for @emberProfileEditorHostKeyPinSha256.
  ///
  /// In en, this message translates to:
  /// **'Host key pin (SHA256:…)'**
  String get emberProfileEditorHostKeyPinSha256;

  /// No description provided for @emberProfileEditorHowTheQuicHandshake.
  ///
  /// In en, this message translates to:
  /// **'How the QUIC handshake shares the link. Conservative is steadier on lossy mobile data; aggressive pushes harder on clean links; Reno is the plain transport default.'**
  String get emberProfileEditorHowTheQuicHandshake;

  /// No description provided for @emberProfileEditorHttpCamouflage.
  ///
  /// In en, this message translates to:
  /// **'HTTP camouflage'**
  String get emberProfileEditorHttpCamouflage;

  /// No description provided for @emberProfileEditorHttpMask.
  ///
  /// In en, this message translates to:
  /// **'HTTP mask'**
  String get emberProfileEditorHttpMask;

  /// No description provided for @emberProfileEditorI1SignaturePacketBefore.
  ///
  /// In en, this message translates to:
  /// **'I1 — signature packet before the handshake'**
  String get emberProfileEditorI1SignaturePacketBefore;

  /// No description provided for @emberProfileEditorI2SignaturePacketResponse.
  ///
  /// In en, this message translates to:
  /// **'I2 — signature packet (response side)'**
  String get emberProfileEditorI2SignaturePacketResponse;

  /// No description provided for @emberProfileEditorI3SignaturePacketUnderload.
  ///
  /// In en, this message translates to:
  /// **'I3 — signature packet (underload)'**
  String get emberProfileEditorI3SignaturePacketUnderload;

  /// No description provided for @emberProfileEditorI4SignaturePacketTransport.
  ///
  /// In en, this message translates to:
  /// **'I4 — signature packet (transport)'**
  String get emberProfileEditorI4SignaturePacketTransport;

  /// No description provided for @emberProfileEditorI5SignaturePacketExtra.
  ///
  /// In en, this message translates to:
  /// **'I5 — signature packet (extra)'**
  String get emberProfileEditorI5SignaturePacketExtra;

  /// No description provided for @emberProfileEditorIsRequired.
  ///
  /// In en, this message translates to:
  /// **'{label} is required.'**
  String emberProfileEditorIsRequired(String label);

  /// No description provided for @emberProfileEditorJ1ControlledJunkPacket.
  ///
  /// In en, this message translates to:
  /// **'J1 — controlled junk packet'**
  String get emberProfileEditorJ1ControlledJunkPacket;

  /// No description provided for @emberProfileEditorJ2ControlledJunkPacket.
  ///
  /// In en, this message translates to:
  /// **'J2 — controlled junk packet'**
  String get emberProfileEditorJ2ControlledJunkPacket;

  /// No description provided for @emberProfileEditorJ3ControlledJunkPacket.
  ///
  /// In en, this message translates to:
  /// **'J3 — controlled junk packet'**
  String get emberProfileEditorJ3ControlledJunkPacket;

  /// No description provided for @emberProfileEditorJcJunkPacketsBefore.
  ///
  /// In en, this message translates to:
  /// **'Jc — junk packets before the handshake'**
  String get emberProfileEditorJcJunkPacketsBefore;

  /// No description provided for @emberProfileEditorJmaxLargestJunkPacket.
  ///
  /// In en, this message translates to:
  /// **'Jmax — largest junk packet (bytes)'**
  String get emberProfileEditorJmaxLargestJunkPacket;

  /// No description provided for @emberProfileEditorJminSmallestJunkPacket.
  ///
  /// In en, this message translates to:
  /// **'Jmin — smallest junk packet (bytes)'**
  String get emberProfileEditorJminSmallestJunkPacket;

  /// No description provided for @emberProfileEditorKeyPassphrase.
  ///
  /// In en, this message translates to:
  /// **'Key passphrase'**
  String get emberProfileEditorKeyPassphrase;

  /// No description provided for @emberProfileEditorKeyPasswordOrKeypair.
  ///
  /// In en, this message translates to:
  /// **'Key (password or keypair)'**
  String get emberProfileEditorKeyPasswordOrKeypair;

  /// No description provided for @emberProfileEditorLeaveSniEmptyTo.
  ///
  /// In en, this message translates to:
  /// **'Leave SNI empty to use the server address. The connection is HTTPS-shaped by design.'**
  String get emberProfileEditorLeaveSniEmptyTo;

  /// No description provided for @emberProfileEditorMaskHost.
  ///
  /// In en, this message translates to:
  /// **'Mask host'**
  String get emberProfileEditorMaskHost;

  /// No description provided for @emberProfileEditorMaskMode.
  ///
  /// In en, this message translates to:
  /// **'Mask mode'**
  String get emberProfileEditorMaskMode;

  /// No description provided for @emberProfileEditorMaskPathRoot.
  ///
  /// In en, this message translates to:
  /// **'Mask path root'**
  String get emberProfileEditorMaskPathRoot;

  /// No description provided for @emberProfileEditorMergePreset.
  ///
  /// In en, this message translates to:
  /// **'Merge preset'**
  String get emberProfileEditorMergePreset;

  /// No description provided for @emberProfileEditorMixedCaseSni.
  ///
  /// In en, this message translates to:
  /// **'Mixed-case SNI'**
  String get emberProfileEditorMixedCaseSni;

  /// No description provided for @emberProfileEditorMlkem768x25519plusNative0rttFrom.
  ///
  /// In en, this message translates to:
  /// **'mlkem768x25519plus.native.0rtt.… — from the link; empty = none'**
  String get emberProfileEditorMlkem768x25519plusNative0rttFrom;

  /// No description provided for @emberProfileEditorMustBeAWhole.
  ///
  /// In en, this message translates to:
  /// **'{label} must be a whole number.'**
  String emberProfileEditorMustBeAWhole(String label);

  /// No description provided for @emberProfileEditorMustBeBetweenAnd.
  ///
  /// In en, this message translates to:
  /// **'{label} must be between {min} and {max}.'**
  String emberProfileEditorMustBeBetweenAnd(
    String label,
    String min,
    String max,
  );

  /// No description provided for @emberProfileEditorMuxThisConfig.
  ///
  /// In en, this message translates to:
  /// **'Mux (this config)'**
  String get emberProfileEditorMuxThisConfig;

  /// No description provided for @emberProfileEditorNaiveproxyViaSingBox.
  ///
  /// In en, this message translates to:
  /// **'NaiveProxy (via sing-box)'**
  String get emberProfileEditorNaiveproxyViaSingBox;

  /// No description provided for @emberProfileEditorNetworkGateway.
  ///
  /// In en, this message translates to:
  /// **'Network gateway'**
  String get emberProfileEditorNetworkGateway;

  /// No description provided for @emberProfileEditorNoEncryptionThisConnection.
  ///
  /// In en, this message translates to:
  /// **'No encryption: this connection is visible to the network — anyone on the path can read it. The patched core accepts such profiles only because some servers still use them.'**
  String get emberProfileEditorNoEncryptionThisConnection;

  /// No description provided for @emberProfileEditorNoServerIsNeeded.
  ///
  /// In en, this message translates to:
  /// **'No server is needed: the key joins this device to your tailnet, and the tunnel exits through the exit node you pick in Tailscale. The key is stored with the profile.'**
  String get emberProfileEditorNoServerIsNeeded;

  /// No description provided for @emberProfileEditorNoneInTheGenerated.
  ///
  /// In en, this message translates to:
  /// **'None in the generated config.'**
  String get emberProfileEditorNoneInTheGenerated;

  /// No description provided for @emberProfileEditorNotTested.
  ///
  /// In en, this message translates to:
  /// **'Not tested'**
  String get emberProfileEditorNotTested;

  /// No description provided for @emberProfileEditorObfsHost.
  ///
  /// In en, this message translates to:
  /// **'Obfs host'**
  String get emberProfileEditorObfsHost;

  /// No description provided for @emberProfileEditorOffForThisConfig.
  ///
  /// In en, this message translates to:
  /// **'Off for this config'**
  String get emberProfileEditorOffForThisConfig;

  /// No description provided for @emberProfileEditorOnForThisConfig.
  ///
  /// In en, this message translates to:
  /// **'On for this config'**
  String get emberProfileEditorOnForThisConfig;

  /// No description provided for @emberProfileEditorOpenconnectViaSingBox.
  ///
  /// In en, this message translates to:
  /// **'OpenConnect (via sing-box)'**
  String get emberProfileEditorOpenconnectViaSingBox;

  /// No description provided for @emberProfileEditorPacketUp.
  ///
  /// In en, this message translates to:
  /// **'Packet up'**
  String get emberProfileEditorPacketUp;

  /// No description provided for @emberProfileEditorPaddingMaxEmpty30.
  ///
  /// In en, this message translates to:
  /// **'Padding max (empty = 30)'**
  String get emberProfileEditorPaddingMaxEmpty30;

  /// No description provided for @emberProfileEditorPaddingMinEmpty10.
  ///
  /// In en, this message translates to:
  /// **'Padding min (empty = 10)'**
  String get emberProfileEditorPaddingMinEmpty10;

  /// No description provided for @emberProfileEditorPatchedCore.
  ///
  /// In en, this message translates to:
  /// **'Patched core'**
  String get emberProfileEditorPatchedCore;

  /// No description provided for @emberProfileEditorPerServerPingThrough.
  ///
  /// In en, this message translates to:
  /// **'Per-server ping through this config · tested {value}-{two}-{two2} {two3}:{two4}'**
  String emberProfileEditorPerServerPingThrough(
    String value,
    String two,
    String two2,
    String two3,
    String two4,
  );

  /// No description provided for @emberProfileEditorPinCurrentCertificate.
  ///
  /// In en, this message translates to:
  /// **'PIN CURRENT CERTIFICATE'**
  String get emberProfileEditorPinCurrentCertificate;

  /// No description provided for @emberProfileEditorPortMustBeBetween.
  ///
  /// In en, this message translates to:
  /// **'Port must be between 1 and 65535.'**
  String get emberProfileEditorPortMustBeBetween;

  /// No description provided for @emberProfileEditorPqVerifyKeyPqv.
  ///
  /// In en, this message translates to:
  /// **'PQ verify key (pqv; empty = off)'**
  String get emberProfileEditorPqVerifyKeyPqv;

  /// No description provided for @emberProfileEditorPrivateKeyPem.
  ///
  /// In en, this message translates to:
  /// **'Private key (PEM)'**
  String get emberProfileEditorPrivateKeyPem;

  /// No description provided for @emberProfileEditorPureDownlink.
  ///
  /// In en, this message translates to:
  /// **'Pure downlink'**
  String get emberProfileEditorPureDownlink;

  /// No description provided for @emberProfileEditorQuicKey.
  ///
  /// In en, this message translates to:
  /// **'QUIC key'**
  String get emberProfileEditorQuicKey;

  /// No description provided for @emberProfileEditorQuicSecurityNoneAes.
  ///
  /// In en, this message translates to:
  /// **'QUIC security (none / aes-128-gcm / chacha20-poly1305)'**
  String get emberProfileEditorQuicSecurityNoneAes;

  /// No description provided for @emberProfileEditorRunSpeedTest.
  ///
  /// In en, this message translates to:
  /// **'Run speed test'**
  String get emberProfileEditorRunSpeedTest;

  /// No description provided for @emberProfileEditorS1HandshakeInitPadding.
  ///
  /// In en, this message translates to:
  /// **'S1 — handshake init padding (bytes)'**
  String get emberProfileEditorS1HandshakeInitPadding;

  /// No description provided for @emberProfileEditorS2HandshakeResponsePadding.
  ///
  /// In en, this message translates to:
  /// **'S2 — handshake response padding (bytes)'**
  String get emberProfileEditorS2HandshakeResponsePadding;

  /// No description provided for @emberProfileEditorS3CookieReplyPadding.
  ///
  /// In en, this message translates to:
  /// **'S3 — cookie reply padding (bytes)'**
  String get emberProfileEditorS3CookieReplyPadding;

  /// No description provided for @emberProfileEditorS4DataPacketPadding.
  ///
  /// In en, this message translates to:
  /// **'S4 — data packet padding (bytes)'**
  String get emberProfileEditorS4DataPacketPadding;

  /// No description provided for @emberProfileEditorSaveTheNodeTo.
  ///
  /// In en, this message translates to:
  /// **'Save the node to connect it'**
  String get emberProfileEditorSaveTheNodeTo;

  /// No description provided for @emberProfileEditorSelectedNotConnected.
  ///
  /// In en, this message translates to:
  /// **'Selected — not connected'**
  String get emberProfileEditorSelectedNotConnected;

  /// No description provided for @emberProfileEditorServedByTheBundled.
  ///
  /// In en, this message translates to:
  /// **'Served by the bundled Mieru client. The username and password are in the basic section above.'**
  String get emberProfileEditorServedByTheBundled;

  /// No description provided for @emberProfileEditorServedByTheBundled2.
  ///
  /// In en, this message translates to:
  /// **'Served by the bundled Sudoku engine (Hiddify\'s sing-box fork) when the Sudoku switch in Settings is on. The key is in the basic section above.'**
  String get emberProfileEditorServedByTheBundled2;

  /// No description provided for @emberProfileEditorServerNameYourLabel.
  ///
  /// In en, this message translates to:
  /// **'Server name: {name} — your label survives subscription refreshes.'**
  String emberProfileEditorServerNameYourLabel(String name);

  /// No description provided for @emberProfileEditorShapedConfigsAreChecked.
  ///
  /// In en, this message translates to:
  /// **'Shaped configs are checked by the core before they can be saved.'**
  String get emberProfileEditorShapedConfigsAreChecked;

  /// No description provided for @emberProfileEditorShareAsQrLink.
  ///
  /// In en, this message translates to:
  /// **'Share as QR / link'**
  String get emberProfileEditorShareAsQrLink;

  /// No description provided for @emberProfileEditorSnellVersion.
  ///
  /// In en, this message translates to:
  /// **'Snell version'**
  String get emberProfileEditorSnellVersion;

  /// No description provided for @emberProfileEditorSnellViaSingBox.
  ///
  /// In en, this message translates to:
  /// **'Snell (via sing-box)'**
  String get emberProfileEditorSnellViaSingBox;

  /// No description provided for @emberProfileEditorSshTunnelsTcpOnly.
  ///
  /// In en, this message translates to:
  /// **'SSH tunnels TCP only — UDP traffic is not carried. A password or a private key is required; the host key pin is optional but recommended.'**
  String get emberProfileEditorSshTunnelsTcpOnly;

  /// No description provided for @emberProfileEditorSshViaSingBox.
  ///
  /// In en, this message translates to:
  /// **'SSH (via sing-box)'**
  String get emberProfileEditorSshViaSingBox;

  /// No description provided for @emberProfileEditorStreamOne.
  ///
  /// In en, this message translates to:
  /// **'Stream one'**
  String get emberProfileEditorStreamOne;

  /// No description provided for @emberProfileEditorStreamUp.
  ///
  /// In en, this message translates to:
  /// **'Stream up'**
  String get emberProfileEditorStreamUp;

  /// No description provided for @emberProfileEditorTableType.
  ///
  /// In en, this message translates to:
  /// **'Table type'**
  String get emberProfileEditorTableType;

  /// No description provided for @emberProfileEditorTailscaleViaSingBox.
  ///
  /// In en, this message translates to:
  /// **'Tailscale (via sing-box)'**
  String get emberProfileEditorTailscaleViaSingBox;

  /// No description provided for @emberProfileEditorTcpHeaderType.
  ///
  /// In en, this message translates to:
  /// **'TCP header type'**
  String get emberProfileEditorTcpHeaderType;

  /// No description provided for @emberProfileEditorTcpNoisePackets.
  ///
  /// In en, this message translates to:
  /// **'TCP noise packets'**
  String get emberProfileEditorTcpNoisePackets;

  /// No description provided for @emberProfileEditorTestDns.
  ///
  /// In en, this message translates to:
  /// **'Test DNS'**
  String get emberProfileEditorTestDns;

  /// No description provided for @emberProfileEditorTestThisNode.
  ///
  /// In en, this message translates to:
  /// **'Test this node'**
  String get emberProfileEditorTestThisNode;

  /// No description provided for @emberProfileEditorTheCheckDidNot.
  ///
  /// In en, this message translates to:
  /// **'The check did not complete: {error}'**
  String emberProfileEditorTheCheckDidNot(String error);

  /// No description provided for @emberProfileEditorTheCheckSendsOne.
  ///
  /// In en, this message translates to:
  /// **'The check sends one request by name through a test core of this config. The full leak test for the connected config is in Settings.'**
  String get emberProfileEditorTheCheckSendsOne;

  /// No description provided for @emberProfileEditorTheCoreRejectedThis.
  ///
  /// In en, this message translates to:
  /// **'The core rejected this config — the shaping details are in the diagnostics log.'**
  String get emberProfileEditorTheCoreRejectedThis;

  /// No description provided for @emberProfileEditorTheDnsAboveTravels.
  ///
  /// In en, this message translates to:
  /// **'The DNS above travels with this config; the tunnel itself uses the DNS from Settings.'**
  String get emberProfileEditorTheDnsAboveTravels;

  /// No description provided for @emberProfileEditorTheFinalmaskMustBe.
  ///
  /// In en, this message translates to:
  /// **'The finalmask must be a JSON object.'**
  String get emberProfileEditorTheFinalmaskMustBe;

  /// No description provided for @emberProfileEditorTheServerAndPort.
  ///
  /// In en, this message translates to:
  /// **'The server and port are in the basic section above, with the username and password. AnyConnect / ocserv servers are the usual targets.'**
  String get emberProfileEditorTheServerAndPort;

  /// No description provided for @emberProfileEditorTheServerDidNot.
  ///
  /// In en, this message translates to:
  /// **'The server did not present a certificate — check the address and port.'**
  String get emberProfileEditorTheServerDidNot;

  /// No description provided for @emberProfileEditorTheseShapeTheWireguard.
  ///
  /// In en, this message translates to:
  /// **'These shape the WireGuard handshake so it does not match the plain protocol signature. They are applied by the AmneziaWG engine on connect and written back on export. The server must be an AmneziaWG server with matching values — against a plain WireGuard server, leave them empty; if the obfuscated tunnel cannot reach the server, Ember falls back to plain WireGuard.'**
  String get emberProfileEditorTheseShapeTheWireguard;

  /// No description provided for @emberProfileEditorThisPluginIsNot.
  ///
  /// In en, this message translates to:
  /// **'This plugin is not applied — the core has no plugin support. The profile connects without it.'**
  String get emberProfileEditorThisPluginIsNot;

  /// No description provided for @emberProfileEditorThisProfileHasNo.
  ///
  /// In en, this message translates to:
  /// **'This profile has no encryption. Turn on “Allow unencrypted” in the Security section to save it.'**
  String get emberProfileEditorThisProfileHasNo;

  /// No description provided for @emberProfileEditorTlsFragmentation.
  ///
  /// In en, this message translates to:
  /// **'TLS fragmentation'**
  String get emberProfileEditorTlsFragmentation;

  /// No description provided for @emberProfileEditorTlsShapingNeedsSecurity.
  ///
  /// In en, this message translates to:
  /// **'TLS shaping needs security set to TLS. TCP noise below works with any security.'**
  String get emberProfileEditorTlsShapingNeedsSecurity;

  /// No description provided for @emberProfileEditorTuicConnectsThroughThe.
  ///
  /// In en, this message translates to:
  /// **'TUIC connects through the sing-box engine built into the app.'**
  String get emberProfileEditorTuicConnectsThroughThe;

  /// No description provided for @emberProfileEditorUnfilterSniShape.
  ///
  /// In en, this message translates to:
  /// **'Unfilter SNI shape'**
  String get emberProfileEditorUnfilterSniShape;

  /// No description provided for @emberProfileEditorUploadSpeed.
  ///
  /// In en, this message translates to:
  /// **'Upload speed'**
  String get emberProfileEditorUploadSpeed;

  /// No description provided for @emberProfileEditorUseTheGlobalSetting.
  ///
  /// In en, this message translates to:
  /// **'Use the global setting'**
  String get emberProfileEditorUseTheGlobalSetting;

  /// No description provided for @emberProfileEditorVersion4IsWhat.
  ///
  /// In en, this message translates to:
  /// **'Version 4 is what the bundled engine accepts; version 5 is refused by it.'**
  String get emberProfileEditorVersion4IsWhat;

  /// No description provided for @emberProfileEditorVlessEncryptionMlkem768Empty.
  ///
  /// In en, this message translates to:
  /// **'VLESS encryption (mlkem768…; empty = none)'**
  String get emberProfileEditorVlessEncryptionMlkem768Empty;

  /// No description provided for @emberProfileEditorVlessEncryptionMustLook.
  ///
  /// In en, this message translates to:
  /// **'VLESS encryption must look like mlkem768x25519plus.native.0rtt.… — fix it or clear the field.'**
  String get emberProfileEditorVlessEncryptionMustLook;

  /// No description provided for @emberProfileEditorXdnsNeedsADomain.
  ///
  /// In en, this message translates to:
  /// **'XDNS needs a domain whose NS records point at an XDNS-capable server. XICMP is experimental: many kernels and carriers drop echo payloads, so a profile can pass every check and still carry nothing — if it connects but nothing loads, turn it off.'**
  String get emberProfileEditorXdnsNeedsADomain;

  /// No description provided for @emberProfileEditorXdnsResolverHostOr.
  ///
  /// In en, this message translates to:
  /// **'XDNS resolver (host or host:port)'**
  String get emberProfileEditorXdnsResolverHostOr;

  /// No description provided for @emberProfileEditorXdnsTunnelDomain.
  ///
  /// In en, this message translates to:
  /// **'XDNS tunnel domain'**
  String get emberProfileEditorXdnsTunnelDomain;

  /// No description provided for @emberProfileEditorXhttpMode.
  ///
  /// In en, this message translates to:
  /// **'XHTTP mode'**
  String get emberProfileEditorXhttpMode;

  /// No description provided for @emberProfileEditorXicmpDatagramMode.
  ///
  /// In en, this message translates to:
  /// **'XICMP datagram mode'**
  String get emberProfileEditorXicmpDatagramMode;

  /// No description provided for @emberProfileEditorYourOwnLabelFor.
  ///
  /// In en, this message translates to:
  /// **'Your own label for this config — it survives subscription refreshes. The server name stays on the share link.'**
  String get emberProfileEditorYourOwnLabelFor;

  /// No description provided for @emberProfileRow1Day.
  ///
  /// In en, this message translates to:
  /// **'1 day'**
  String get emberProfileRow1Day;

  /// No description provided for @emberProfileRow1Hour.
  ///
  /// In en, this message translates to:
  /// **'1 hour'**
  String get emberProfileRow1Hour;

  /// No description provided for @emberProfileRow1Week.
  ///
  /// In en, this message translates to:
  /// **'1 week'**
  String get emberProfileRow1Week;

  /// No description provided for @emberProfileRow30Days.
  ///
  /// In en, this message translates to:
  /// **'30 days'**
  String get emberProfileRow30Days;

  /// No description provided for @emberProfileRowActive.
  ///
  /// In en, this message translates to:
  /// **'ACTIVE'**
  String get emberProfileRowActive;

  /// No description provided for @emberProfileRowAddToFavorites.
  ///
  /// In en, this message translates to:
  /// **'Add to favorites'**
  String get emberProfileRowAddToFavorites;

  /// No description provided for @emberProfileRowCheckServices.
  ///
  /// In en, this message translates to:
  /// **'Check services'**
  String get emberProfileRowCheckServices;

  /// No description provided for @emberProfileRowConfigName.
  ///
  /// In en, this message translates to:
  /// **'Config name'**
  String get emberProfileRowConfigName;

  /// No description provided for @emberProfileRowCopyLink.
  ///
  /// In en, this message translates to:
  /// **'Copy link'**
  String get emberProfileRowCopyLink;

  /// No description provided for @emberProfileRowCopyProtectedLinku2026.
  ///
  /// In en, this message translates to:
  /// **'Copy protected link…'**
  String get emberProfileRowCopyProtectedLinku2026;

  /// No description provided for @emberProfileRowDeleteProfile.
  ///
  /// In en, this message translates to:
  /// **'Delete profile?'**
  String get emberProfileRowDeleteProfile;

  /// No description provided for @emberProfileRowDeleteThisCannotBe.
  ///
  /// In en, this message translates to:
  /// **'Delete \"{displayName}\"? This cannot be undone. If it is connected, it is disconnected first.'**
  String emberProfileRowDeleteThisCannotBe(String displayName);

  /// No description provided for @emberProfileRowDisconnect.
  ///
  /// In en, this message translates to:
  /// **'Disconnect'**
  String get emberProfileRowDisconnect;

  /// No description provided for @emberProfileRowDown.
  ///
  /// In en, this message translates to:
  /// **'{speedTest}: {value}Down {fmtRate}{value2}'**
  String emberProfileRowDown(
    String speedTest,
    String value,
    String fmtRate,
    String value2,
  );

  /// No description provided for @emberProfileRowExpiresIn.
  ///
  /// In en, this message translates to:
  /// **'Expires in'**
  String get emberProfileRowExpiresIn;

  /// No description provided for @emberProfileRowLastSpeedTest.
  ///
  /// In en, this message translates to:
  /// **'Last speed test {fmtRate}'**
  String emberProfileRowLastSpeedTest(String fmtRate);

  /// No description provided for @emberProfileRowNotSecure.
  ///
  /// In en, this message translates to:
  /// **'Not secure'**
  String get emberProfileRowNotSecure;

  /// No description provided for @emberProfileRowNotSecureThisIs.
  ///
  /// In en, this message translates to:
  /// **'Not secure — this is {insecureProxyReason}. Anyone on the network path can read the traffic through it.'**
  String emberProfileRowNotSecureThisIs(String insecureProxyReason);

  /// No description provided for @emberProfileRowProtectedLink.
  ///
  /// In en, this message translates to:
  /// **'Protected link'**
  String get emberProfileRowProtectedLink;

  /// No description provided for @emberProfileRowProtectedLinkCopiedIt.
  ///
  /// In en, this message translates to:
  /// **'Protected link copied — it clears itself in a minute.'**
  String get emberProfileRowProtectedLinkCopiedIt;

  /// No description provided for @emberProfileRowRemoveFromFavorites.
  ///
  /// In en, this message translates to:
  /// **'Remove from favorites'**
  String get emberProfileRowRemoveFromFavorites;

  /// No description provided for @emberProfileRowRename.
  ///
  /// In en, this message translates to:
  /// **'Rename'**
  String get emberProfileRowRename;

  /// No description provided for @emberProfileRowRenameConfig.
  ///
  /// In en, this message translates to:
  /// **'Rename config'**
  String get emberProfileRowRenameConfig;

  /// No description provided for @emberProfileRowRenameu2026.
  ///
  /// In en, this message translates to:
  /// **'Rename…'**
  String get emberProfileRowRenameu2026;

  /// No description provided for @emberProfileRowSandboxTest.
  ///
  /// In en, this message translates to:
  /// **'Sandbox test'**
  String get emberProfileRowSandboxTest;

  /// No description provided for @emberProfileRowSidecarBusy.
  ///
  /// In en, this message translates to:
  /// **'Sidecar busy'**
  String get emberProfileRowSidecarBusy;

  /// No description provided for @emberProfileRowSpeedTestDownUp.
  ///
  /// In en, this message translates to:
  /// **'Speed test Down {fmtRate} · Up {fmtRate2}'**
  String emberProfileRowSpeedTestDownUp(String fmtRate, String fmtRate2);

  /// No description provided for @emberProfileRowTcpConnectFailed.
  ///
  /// In en, this message translates to:
  /// **'TCP connect failed'**
  String get emberProfileRowTcpConnectFailed;

  /// No description provided for @emberProfileRowTcpConnectFailedThe.
  ///
  /// In en, this message translates to:
  /// **'TCP connect failed — the endpoint did not answer.'**
  String get emberProfileRowTcpConnectFailedThe;

  /// No description provided for @emberProfileRowTcpConnectMs.
  ///
  /// In en, this message translates to:
  /// **'TCP connect {latDigits} ms'**
  String emberProfileRowTcpConnectMs(String latDigits);

  /// No description provided for @emberProfileRowTcpConnectMs2.
  ///
  /// In en, this message translates to:
  /// **'TCP connect: {latDigits} ms'**
  String emberProfileRowTcpConnectMs2(String latDigits);

  /// No description provided for @emberProfileRowTcpPing.
  ///
  /// In en, this message translates to:
  /// **'TCP ping'**
  String get emberProfileRowTcpPing;

  /// No description provided for @emberProfileRowText.
  ///
  /// In en, this message translates to:
  /// **'{delayTest}: {latDigits} {msUnit}'**
  String emberProfileRowText(String delayTest, String latDigits, String msUnit);

  /// No description provided for @emberProfileRowTheLinkIsEncrypted.
  ///
  /// In en, this message translates to:
  /// **'The link is encrypted with this password and carries an expiry. Share the password separately.'**
  String get emberProfileRowTheLinkIsEncrypted;

  /// No description provided for @emberProfileRowTheTunnelDidNot.
  ///
  /// In en, this message translates to:
  /// **'The tunnel did not start — check the core logs'**
  String get emberProfileRowTheTunnelDidNot;

  /// No description provided for @emberProfileRowUnknown.
  ///
  /// In en, this message translates to:
  /// **'Unknown'**
  String get emberProfileRowUnknown;

  /// No description provided for @emberProfileRowWarmMs.
  ///
  /// In en, this message translates to:
  /// **'warm {latDigits}ms'**
  String emberProfileRowWarmMs(String latDigits);

  /// No description provided for @emberServers1SubscriptionCouldNot.
  ///
  /// In en, this message translates to:
  /// **'1 subscription could not refresh automatically — its list may be out of date.'**
  String get emberServers1SubscriptionCouldNot;

  /// No description provided for @emberServersAdd.
  ///
  /// In en, this message translates to:
  /// **'Add'**
  String get emberServersAdd;

  /// No description provided for @emberServersAllConfigs.
  ///
  /// In en, this message translates to:
  /// **'All configs'**
  String get emberServersAllConfigs;

  /// No description provided for @emberServersByCountry.
  ///
  /// In en, this message translates to:
  /// **'By country'**
  String get emberServersByCountry;

  /// No description provided for @emberServersCfCleanIp.
  ///
  /// In en, this message translates to:
  /// **'CF clean IP'**
  String get emberServersCfCleanIp;

  /// No description provided for @emberServersCheckingTlsHandshakes.
  ///
  /// In en, this message translates to:
  /// **'Checking TLS handshakes'**
  String get emberServersCheckingTlsHandshakes;

  /// No description provided for @emberServersClearSearch.
  ///
  /// In en, this message translates to:
  /// **'Clear search'**
  String get emberServersClearSearch;

  /// No description provided for @emberServersClearSelection.
  ///
  /// In en, this message translates to:
  /// **'Clear selection'**
  String get emberServersClearSelection;

  /// No description provided for @emberServersCloudflareEndpoints.
  ///
  /// In en, this message translates to:
  /// **'Cloudflare endpoints'**
  String get emberServersCloudflareEndpoints;

  /// No description provided for @emberServersConfigsFromASubscription.
  ///
  /// In en, this message translates to:
  /// **'Configs from a subscription can come back on its next refresh; hand-added configs are gone for good.'**
  String get emberServersConfigsFromASubscription;

  /// No description provided for @emberServersCouldNotLoadLocations.
  ///
  /// In en, this message translates to:
  /// **'Could not load locations.'**
  String get emberServersCouldNotLoadLocations;

  /// No description provided for @emberServersDelete.
  ///
  /// In en, this message translates to:
  /// **'Delete'**
  String get emberServersDelete;

  /// No description provided for @emberServersDeleteConfigs.
  ///
  /// In en, this message translates to:
  /// **'Delete {length} configs?'**
  String emberServersDeleteConfigs(String length);

  /// No description provided for @emberServersEveryConfigWhoseLast.
  ///
  /// In en, this message translates to:
  /// **'Every config whose last delay test failed will be removed. Configs that were never tested stay.'**
  String get emberServersEveryConfigWhoseLast;

  /// No description provided for @emberServersFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed'**
  String get emberServersFailed;

  /// No description provided for @emberServersKeepFastestN.
  ///
  /// In en, this message translates to:
  /// **'Keep fastest N…'**
  String get emberServersKeepFastestN;

  /// No description provided for @emberServersKeepOnlyWorking.
  ///
  /// In en, this message translates to:
  /// **'Keep only working?'**
  String get emberServersKeepOnlyWorking;

  /// No description provided for @emberServersKeepWorkingOnly.
  ///
  /// In en, this message translates to:
  /// **'Keep working only'**
  String get emberServersKeepWorkingOnly;

  /// No description provided for @emberServersMozillaLocations.
  ///
  /// In en, this message translates to:
  /// **'Mozilla Locations'**
  String get emberServersMozillaLocations;

  /// No description provided for @emberServersNoConfigsMatchThe.
  ///
  /// In en, this message translates to:
  /// **'No configs match the search.'**
  String get emberServersNoConfigsMatchThe;

  /// No description provided for @emberServersNothingToRemove.
  ///
  /// In en, this message translates to:
  /// **'Nothing to remove'**
  String get emberServersNothingToRemove;

  /// No description provided for @emberServersPingSweepAllConfigs.
  ///
  /// In en, this message translates to:
  /// **'Ping sweep — all configs'**
  String get emberServersPingSweepAllConfigs;

  /// No description provided for @emberServersPingSweepTestedAnswered.
  ///
  /// In en, this message translates to:
  /// **'Ping sweep: {tested} tested · {answered} answered · {cut} cut to quarantine'**
  String emberServersPingSweepTestedAnswered(
    String tested,
    String answered,
    String cut,
  );

  /// No description provided for @emberServersPingThisGroup.
  ///
  /// In en, this message translates to:
  /// **'Ping this group'**
  String get emberServersPingThisGroup;

  /// No description provided for @emberServersProbingEndpoints.
  ///
  /// In en, this message translates to:
  /// **'Probing endpoints'**
  String get emberServersProbingEndpoints;

  /// No description provided for @emberServersQrScan.
  ///
  /// In en, this message translates to:
  /// **'QR Scan'**
  String get emberServersQrScan;

  /// No description provided for @emberServersRecentlyDeleted.
  ///
  /// In en, this message translates to:
  /// **'Recently deleted ({latDigits})'**
  String emberServersRecentlyDeleted(String latDigits);

  /// No description provided for @emberServersRemoveFailed.
  ///
  /// In en, this message translates to:
  /// **'Remove failed'**
  String get emberServersRemoveFailed;

  /// No description provided for @emberServersRemovedFailedConfig.
  ///
  /// In en, this message translates to:
  /// **'Removed {latDigits} failed config{value}'**
  String emberServersRemovedFailedConfig(String latDigits, String value);

  /// No description provided for @emberServersRemovedSlowerConfig.
  ///
  /// In en, this message translates to:
  /// **'Removed {latDigits} slower config{value}'**
  String emberServersRemovedSlowerConfig(String latDigits, String value);

  /// No description provided for @emberServersSelected.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} selected'**
  String emberServersSelected(String latDigits);

  /// No description provided for @emberServersShownConfigs.
  ///
  /// In en, this message translates to:
  /// **'Shown configs'**
  String get emberServersShownConfigs;

  /// No description provided for @emberServersStar.
  ///
  /// In en, this message translates to:
  /// **'Star'**
  String get emberServersStar;

  /// No description provided for @emberServersStopPing.
  ///
  /// In en, this message translates to:
  /// **'Stop ping'**
  String get emberServersStopPing;

  /// No description provided for @emberServersStoppingPreviousScanTapAgain.
  ///
  /// In en, this message translates to:
  /// **'Stopping the previous scan — tap again to ping'**
  String get emberServersStoppingPreviousScanTapAgain;

  /// No description provided for @emberServersSubscriptionsCouldNotRefresh.
  ///
  /// In en, this message translates to:
  /// **'{failing} subscriptions could not refresh automatically — their lists may be out of date.'**
  String emberServersSubscriptionsCouldNotRefresh(String failing);

  /// No description provided for @emberServersTest.
  ///
  /// In en, this message translates to:
  /// **'Test'**
  String get emberServersTest;

  /// No description provided for @emberServersTestingTunnels.
  ///
  /// In en, this message translates to:
  /// **'Testing tunnels'**
  String get emberServersTestingTunnels;

  /// No description provided for @emberServersTheLocationDidNot.
  ///
  /// In en, this message translates to:
  /// **'The location did not change: {value}'**
  String emberServersTheLocationDidNot(String value);

  /// No description provided for @emberServersTheSelectedConfigsAre.
  ///
  /// In en, this message translates to:
  /// **'The selected configs are removed. A config that is connected is disconnected first.'**
  String get emberServersTheSelectedConfigsAre;

  /// No description provided for @emberServersUnknownExit.
  ///
  /// In en, this message translates to:
  /// **'Unknown exit'**
  String get emberServersUnknownExit;

  /// No description provided for @emberServersV2ray.
  ///
  /// In en, this message translates to:
  /// **'V2Ray'**
  String get emberServersV2ray;

  /// No description provided for @emberServersWorkingCount.
  ///
  /// In en, this message translates to:
  /// **'{base} · {latDigits} working'**
  String emberServersWorkingCount(String base, String latDigits);

  /// No description provided for @emberProfileRowUpRate.
  ///
  /// In en, this message translates to:
  /// **' · Up {fmtRate}'**
  String emberProfileRowUpRate(String fmtRate);

  /// No description provided for @emberLanternPagesAddYourLanternServer.
  ///
  /// In en, this message translates to:
  /// **'Add your Lantern server'**
  String get emberLanternPagesAddYourLanternServer;

  /// No description provided for @emberLanternPagesDeleteTheSavedLantern.
  ///
  /// In en, this message translates to:
  /// **'Delete the saved Lantern logs?'**
  String get emberLanternPagesDeleteTheSavedLantern;

  /// No description provided for @emberLanternPagesLantern.
  ///
  /// In en, this message translates to:
  /// **'Lantern'**
  String get emberLanternPagesLantern;

  /// No description provided for @emberLanternPagesLanternChoosesTheFastest.
  ///
  /// In en, this message translates to:
  /// **'Lantern chooses the fastest exit itself.'**
  String get emberLanternPagesLanternChoosesTheFastest;

  /// No description provided for @emberLanternPagesLanternLogs.
  ///
  /// In en, this message translates to:
  /// **'Lantern logs'**
  String get emberLanternPagesLanternLogs;

  /// No description provided for @emberLanternPagesLanternSendsTheServices.
  ///
  /// In en, this message translates to:
  /// **'Lantern sends the services on its own list direct, outside the tunnel.'**
  String get emberLanternPagesLanternSendsTheServices;

  /// No description provided for @emberLanternPagesNoAccountLanternConnects.
  ///
  /// In en, this message translates to:
  /// **'No account — Lantern connects anonymously.'**
  String get emberLanternPagesNoAccountLanternConnects;

  /// No description provided for @emberLanternPagesNoListCachedYet.
  ///
  /// In en, this message translates to:
  /// **'No list cached yet.'**
  String get emberLanternPagesNoListCachedYet;

  /// No description provided for @emberLanternPagesNoServerKeyYet.
  ///
  /// In en, this message translates to:
  /// **'No server key yet — paste the lantern:// link your server manager prints.'**
  String get emberLanternPagesNoServerKeyYet;

  /// No description provided for @emberLanternPagesNoServerListYet.
  ///
  /// In en, this message translates to:
  /// **'No server list yet — the core fetches one when it connects, or fetch it now.'**
  String get emberLanternPagesNoServerListYet;

  /// No description provided for @emberLanternPagesNotConnected.
  ///
  /// In en, this message translates to:
  /// **'NOT CONNECTED'**
  String get emberLanternPagesNotConnected;

  /// No description provided for @emberLanternPagesPasteKey.
  ///
  /// In en, this message translates to:
  /// **'Paste key'**
  String get emberLanternPagesPasteKey;

  /// No description provided for @emberLanternPagesPasteTheLanternKey.
  ///
  /// In en, this message translates to:
  /// **'Paste the lantern:// key your server manager prints. It is registered with the Lantern core as your private server — not added to the V2Ray configs.'**
  String get emberLanternPagesPasteTheLanternKey;

  /// No description provided for @emberLanternPagesPrivateServer.
  ///
  /// In en, this message translates to:
  /// **'PRIVATE SERVER'**
  String get emberLanternPagesPrivateServer;

  /// No description provided for @emberLanternPagesRefreshList.
  ///
  /// In en, this message translates to:
  /// **'Refresh list'**
  String get emberLanternPagesRefreshList;

  /// No description provided for @emberLanternPagesRemoveKey.
  ///
  /// In en, this message translates to:
  /// **'Remove key'**
  String get emberLanternPagesRemoveKey;

  /// No description provided for @emberLanternPagesReplaceKey.
  ///
  /// In en, this message translates to:
  /// **'Replace key'**
  String get emberLanternPagesReplaceKey;

  /// No description provided for @emberLanternPagesSaveKey.
  ///
  /// In en, this message translates to:
  /// **'Save key'**
  String get emberLanternPagesSaveKey;

  /// No description provided for @emberLanternPagesServerKeySaved.
  ///
  /// In en, this message translates to:
  /// **'Server key saved.'**
  String get emberLanternPagesServerKeySaved;

  /// No description provided for @emberLanternPagesServerList.
  ///
  /// In en, this message translates to:
  /// **'Server list'**
  String get emberLanternPagesServerList;

  /// No description provided for @emberLanternPagesServerListUpdatedServers.
  ///
  /// In en, this message translates to:
  /// **'Server list updated — {latDigits} servers'**
  String emberLanternPagesServerListUpdatedServers(String latDigits);

  /// No description provided for @emberLanternPagesServerMode.
  ///
  /// In en, this message translates to:
  /// **'Server mode'**
  String get emberLanternPagesServerMode;

  /// No description provided for @emberLanternPagesServers.
  ///
  /// In en, this message translates to:
  /// **'Servers: {latDigits}'**
  String emberLanternPagesServers(String latDigits);

  /// No description provided for @emberLanternPagesServersCached.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} servers cached.'**
  String emberLanternPagesServersCached(String latDigits);

  /// No description provided for @emberLanternPagesServersInTheCurrent.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} servers in the current list'**
  String emberLanternPagesServersInTheCurrent(String latDigits);

  /// No description provided for @emberLanternPagesServersInTheCurrent2.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} servers in the current list. Automatic lets the core pick the fastest exit; picking a server pins the connection to it — while connected the switch happens right away, while disconnected the pick applies at the next connect.'**
  String emberLanternPagesServersInTheCurrent2(String latDigits);

  /// No description provided for @emberLanternPagesSmartRouting.
  ///
  /// In en, this message translates to:
  /// **'Smart routing'**
  String get emberLanternPagesSmartRouting;

  /// No description provided for @emberLanternPagesThatTextCarriesNo.
  ///
  /// In en, this message translates to:
  /// **'That text carries no lantern:// private-server key.'**
  String get emberLanternPagesThatTextCarriesNo;

  /// No description provided for @emberLanternPagesTheCoreChoosesThe.
  ///
  /// In en, this message translates to:
  /// **'The core chooses the fastest exit'**
  String get emberLanternPagesTheCoreChoosesThe;

  /// No description provided for @emberLanternPagesTheEngineReportedAn.
  ///
  /// In en, this message translates to:
  /// **'The engine reported an error — the detail is in the engine logs.'**
  String get emberLanternPagesTheEngineReportedAn;

  /// No description provided for @emberLanternPagesTheLanternCoreIs.
  ///
  /// In en, this message translates to:
  /// **'The Lantern core is not included in this build (it ships for arm64 phones).'**
  String get emberLanternPagesTheLanternCoreIs;

  /// No description provided for @emberLanternPagesTheLanternEngineFailed.
  ///
  /// In en, this message translates to:
  /// **'The Lantern engine failed to start'**
  String get emberLanternPagesTheLanternEngineFailed;

  /// No description provided for @emberLanternPagesTheListHasNot.
  ///
  /// In en, this message translates to:
  /// **'The list has not arrived yet — try again in a moment'**
  String get emberLanternPagesTheListHasNot;

  /// No description provided for @emberLanternPagesYourOwnServerIn.
  ///
  /// In en, this message translates to:
  /// **'Your own server — in Private mode it is registered with the Lantern core itself before connecting, and the connection is pinned to it. Its country shows here after the first registration.'**
  String get emberLanternPagesYourOwnServerIn;

  /// No description provided for @emberLanternPagesYourOwnServerRegistered.
  ///
  /// In en, this message translates to:
  /// **'Your own server ({privateName}) — registered with the Lantern core itself in Private mode, and the connection is pinned to it: this server, or no connection.'**
  String emberLanternPagesYourOwnServerRegistered(String privateName);

  /// No description provided for @emberMozillaBootstrapBootstrapFailed.
  ///
  /// In en, this message translates to:
  /// **'Bootstrap failed.'**
  String get emberMozillaBootstrapBootstrapFailed;

  /// No description provided for @emberMozillaBootstrapBootstrapVia.
  ///
  /// In en, this message translates to:
  /// **'Bootstrap via {donorName}…'**
  String emberMozillaBootstrapBootstrapVia(String donorName);

  /// No description provided for @emberMozillaBootstrapBootstrapVia2.
  ///
  /// In en, this message translates to:
  /// **'Bootstrap via'**
  String get emberMozillaBootstrapBootstrapVia2;

  /// No description provided for @emberMozillaBootstrapBootstrapViaCloudflareRelay.
  ///
  /// In en, this message translates to:
  /// **'Bootstrap via Cloudflare relay on next connect'**
  String get emberMozillaBootstrapBootstrapViaCloudflareRelay;

  /// No description provided for @emberMozillaBootstrapBootstrapViaCouldNot.
  ///
  /// In en, this message translates to:
  /// **'Bootstrap via {donorName} could not start.'**
  String emberMozillaBootstrapBootstrapViaCouldNot(String donorName);

  /// No description provided for @emberMozillaBootstrapBootstrapViaFailed.
  ///
  /// In en, this message translates to:
  /// **'Bootstrap via {donorName} failed.'**
  String emberMozillaBootstrapBootstrapViaFailed(String donorName);

  /// No description provided for @emberMozillaBootstrapBootstrapViaOnNext.
  ///
  /// In en, this message translates to:
  /// **'Bootstrap via {donorName} on next connect'**
  String emberMozillaBootstrapBootstrapViaOnNext(String donorName);

  /// No description provided for @emberMozillaBootstrapBootstrapViaTimedOut.
  ///
  /// In en, this message translates to:
  /// **'Bootstrap via {donorName} timed out — the donor did not come up.'**
  String emberMozillaBootstrapBootstrapViaTimedOut(String donorName);

  /// No description provided for @emberMozillaBootstrapCloudflareRelay.
  ///
  /// In en, this message translates to:
  /// **'Cloudflare relay'**
  String get emberMozillaBootstrapCloudflareRelay;

  /// No description provided for @emberMozillaBootstrapControlPlaneRelay.
  ///
  /// In en, this message translates to:
  /// **'Control-plane relay'**
  String get emberMozillaBootstrapControlPlaneRelay;

  /// No description provided for @emberMozillaBootstrapKeySavedTypeTo.
  ///
  /// In en, this message translates to:
  /// **'Key saved — type to replace it'**
  String get emberMozillaBootstrapKeySavedTypeTo;

  /// No description provided for @emberMozillaBootstrapNoV2rayConfigIs.
  ///
  /// In en, this message translates to:
  /// **'No V2Ray config is selected to bootstrap through.'**
  String get emberMozillaBootstrapNoV2rayConfigIs;

  /// No description provided for @emberMozillaBootstrapOnlyMozillaSignIn.
  ///
  /// In en, this message translates to:
  /// **'Only Mozilla sign-in and pass requests cross the relay — never tunnel traffic.'**
  String get emberMozillaBootstrapOnlyMozillaSignIn;

  /// No description provided for @emberMozillaBootstrapPassReady.
  ///
  /// In en, this message translates to:
  /// **'Pass ready'**
  String get emberMozillaBootstrapPassReady;

  /// No description provided for @emberMozillaBootstrapPassReadyU2014Mozilla.
  ///
  /// In en, this message translates to:
  /// **'Pass ready — Mozilla can connect directly now.'**
  String get emberMozillaBootstrapPassReadyU2014Mozilla;

  /// No description provided for @emberMozillaBootstrapPrepareNow.
  ///
  /// In en, this message translates to:
  /// **'Prepare now'**
  String get emberMozillaBootstrapPrepareNow;

  /// No description provided for @emberMozillaBootstrapRelayBaseUrl.
  ///
  /// In en, this message translates to:
  /// **'Relay base URL'**
  String get emberMozillaBootstrapRelayBaseUrl;

  /// No description provided for @emberMozillaBootstrapRelayKey.
  ///
  /// In en, this message translates to:
  /// **'Relay key'**
  String get emberMozillaBootstrapRelayKey;

  /// No description provided for @emberMozillaBootstrapRelaySaved.
  ///
  /// In en, this message translates to:
  /// **'Relay saved.'**
  String get emberMozillaBootstrapRelaySaved;

  /// No description provided for @emberMozillaBootstrapSaveRelay.
  ///
  /// In en, this message translates to:
  /// **'Save relay'**
  String get emberMozillaBootstrapSaveRelay;

  /// No description provided for @emberMozillaBootstrapTheRelayCouldNot.
  ///
  /// In en, this message translates to:
  /// **'The relay could not be saved — check the URL and key.'**
  String get emberMozillaBootstrapTheRelayCouldNot;

  /// No description provided for @emberMozillaBootstrapTheRelayKeySecret.
  ///
  /// In en, this message translates to:
  /// **'The RELAY_KEY secret of your Worker'**
  String get emberMozillaBootstrapTheRelayKeySecret;

  /// No description provided for @emberMozillaBootstrapApiRelaySub.
  ///
  /// In en, this message translates to:
  /// **'Route Mozilla sign-in requests through the saved relay when the direct path is blocked.'**
  String get emberMozillaBootstrapApiRelaySub;

  /// No description provided for @emberMozillaBootstrapApiRelayToggle.
  ///
  /// In en, this message translates to:
  /// **'Use the relay for control-plane requests'**
  String get emberMozillaBootstrapApiRelayToggle;

  /// No description provided for @emberMozillaBootstrapCopyReport.
  ///
  /// In en, this message translates to:
  /// **'Copy report'**
  String get emberMozillaBootstrapCopyReport;

  /// No description provided for @emberMozillaBootstrapRelayTestCoreUnreachable.
  ///
  /// In en, this message translates to:
  /// **'The core could not be reached.'**
  String get emberMozillaBootstrapRelayTestCoreUnreachable;

  /// No description provided for @emberMozillaBootstrapRelayTestFailed.
  ///
  /// In en, this message translates to:
  /// **'Relay test failed'**
  String get emberMozillaBootstrapRelayTestFailed;

  /// No description provided for @emberMozillaBootstrapRelayTestPassed.
  ///
  /// In en, this message translates to:
  /// **'Relay test passed'**
  String get emberMozillaBootstrapRelayTestPassed;

  /// No description provided for @emberMozillaBootstrapReportCopied.
  ///
  /// In en, this message translates to:
  /// **'Report copied'**
  String get emberMozillaBootstrapReportCopied;

  /// No description provided for @emberMozillaBootstrapSharedRelay.
  ///
  /// In en, this message translates to:
  /// **'Shared relay'**
  String get emberMozillaBootstrapSharedRelay;

  /// No description provided for @emberMozillaBootstrapSharedRelayCouldNot.
  ///
  /// In en, this message translates to:
  /// **'The shared relay could not be turned on.'**
  String get emberMozillaBootstrapSharedRelayCouldNot;

  /// No description provided for @emberMozillaBootstrapSharedRelaySub.
  ///
  /// In en, this message translates to:
  /// **'Use the shared Guardian relay pool when Mozilla is blocked. No relay list is configured yet.'**
  String get emberMozillaBootstrapSharedRelaySub;

  /// No description provided for @emberMozillaBootstrapSharedRelayNoHost.
  ///
  /// In en, this message translates to:
  /// **'Shared relay: no relay host configured — the pool has no nodes yet.'**
  String get emberMozillaBootstrapSharedRelayNoHost;

  /// No description provided for @emberMozillaBootstrapSharedRelayToggle.
  ///
  /// In en, this message translates to:
  /// **'Shared Guardian relay'**
  String get emberMozillaBootstrapSharedRelayToggle;

  /// No description provided for @emberMozillaBootstrapTestRelay.
  ///
  /// In en, this message translates to:
  /// **'Test relay'**
  String get emberMozillaBootstrapTestRelay;

  /// No description provided for @emberMozillaBootstrapTesting.
  ///
  /// In en, this message translates to:
  /// **'Testing…'**
  String get emberMozillaBootstrapTesting;

  /// No description provided for @emberMozillaBootstrapWarpBackup.
  ///
  /// In en, this message translates to:
  /// **'WARP backup when Mozilla fails'**
  String get emberMozillaBootstrapWarpBackup;

  /// No description provided for @emberMozillaBootstrapWarpBackupFailed.
  ///
  /// In en, this message translates to:
  /// **'Mozilla failed, and the WARP backup failed too.'**
  String get emberMozillaBootstrapWarpBackupFailed;

  /// No description provided for @emberMozillaBootstrapWarpBackupOn.
  ///
  /// In en, this message translates to:
  /// **'Mozilla failed — connected via WARP'**
  String get emberMozillaBootstrapWarpBackupOn;

  /// No description provided for @emberMozillaBootstrapWarpBackupSub.
  ///
  /// In en, this message translates to:
  /// **'If Mozilla fails to connect, connect with WARP instead. Off by default.'**
  String get emberMozillaBootstrapWarpBackupSub;

  /// No description provided for @emberMozillaBootstrapWhenMozillaIsBlocked.
  ///
  /// In en, this message translates to:
  /// **'When Mozilla is blocked in this region (HTTP 451), one sign-in handoff through another route fetches the pass Mozilla needs; the tunnel itself always connects directly.'**
  String get emberMozillaBootstrapWhenMozillaIsBlocked;

  /// No description provided for @emberOpenvpnPagesAuthFailed.
  ///
  /// In en, this message translates to:
  /// **'auth failed'**
  String get emberOpenvpnPagesAuthFailed;

  /// No description provided for @emberOpenvpnPagesAuthenticationFailed.
  ///
  /// In en, this message translates to:
  /// **'authentication failed'**
  String get emberOpenvpnPagesAuthenticationFailed;

  /// No description provided for @emberOpenvpnPagesChange.
  ///
  /// In en, this message translates to:
  /// **'Change'**
  String get emberOpenvpnPagesChange;

  /// No description provided for @emberOpenvpnPagesClearLogs.
  ///
  /// In en, this message translates to:
  /// **'Clear logs'**
  String get emberOpenvpnPagesClearLogs;

  /// No description provided for @emberOpenvpnPagesClearLogs2.
  ///
  /// In en, this message translates to:
  /// **'Clear logs?'**
  String get emberOpenvpnPagesClearLogs2;

  /// No description provided for @emberOpenvpnPagesCouldNotSaveThe.
  ///
  /// In en, this message translates to:
  /// **'Could not save the credentials on this device'**
  String get emberOpenvpnPagesCouldNotSaveThe;

  /// No description provided for @emberOpenvpnPagesCouldNotSaveThe2.
  ///
  /// In en, this message translates to:
  /// **'Could not save the credentials'**
  String get emberOpenvpnPagesCouldNotSaveThe2;

  /// No description provided for @emberOpenvpnPagesCredentialsAreKeptIn.
  ///
  /// In en, this message translates to:
  /// **'Credentials are kept in the system keystore and never leave the device.'**
  String get emberOpenvpnPagesCredentialsAreKeptIn;

  /// No description provided for @emberOpenvpnPagesCredentialsSavedFor.
  ///
  /// In en, this message translates to:
  /// **'Credentials saved for {name}'**
  String emberOpenvpnPagesCredentialsSavedFor(String name);

  /// No description provided for @emberOpenvpnPagesCredentialsSavedOnThis.
  ///
  /// In en, this message translates to:
  /// **'Credentials saved on this device (keystore).'**
  String get emberOpenvpnPagesCredentialsSavedOnThis;

  /// No description provided for @emberOpenvpnPagesDeleteProfile.
  ///
  /// In en, this message translates to:
  /// **'Delete profile'**
  String get emberOpenvpnPagesDeleteProfile;

  /// No description provided for @emberOpenvpnPagesDeleteTheSavedOpenvpn.
  ///
  /// In en, this message translates to:
  /// **'Delete the saved OpenVPN logs?'**
  String get emberOpenvpnPagesDeleteTheSavedOpenvpn;

  /// No description provided for @emberOpenvpnPagesDeleteThisCannotBe.
  ///
  /// In en, this message translates to:
  /// **'Delete \"{name}\"? This cannot be undone. If it is connected, it is disconnected first.'**
  String emberOpenvpnPagesDeleteThisCannotBe(String name);

  /// No description provided for @emberOpenvpnPagesEngineLog.
  ///
  /// In en, this message translates to:
  /// **'Engine log'**
  String get emberOpenvpnPagesEngineLog;

  /// No description provided for @emberOpenvpnPagesEngineLogLastLines.
  ///
  /// In en, this message translates to:
  /// **'Engine log (last lines)'**
  String get emberOpenvpnPagesEngineLogLastLines;

  /// No description provided for @emberOpenvpnPagesExit.
  ///
  /// In en, this message translates to:
  /// **'Exit: {exitLine}'**
  String emberOpenvpnPagesExit(String exitLine);

  /// No description provided for @emberOpenvpnPagesImportAOvpnFile.
  ///
  /// In en, this message translates to:
  /// **'Import a .ovpn file from storage, or paste one. The profile lands in this engine’s list, selected and ready to connect.'**
  String get emberOpenvpnPagesImportAOvpnFile;

  /// No description provided for @emberOpenvpnPagesImportFailed.
  ///
  /// In en, this message translates to:
  /// **'Import failed — {ovpnImportErrorText}{ovpnImportErrorText2}'**
  String emberOpenvpnPagesImportFailed(
    String ovpnImportErrorText,
    String ovpnImportErrorText2,
  );

  /// No description provided for @emberOpenvpnPagesImportPaste.
  ///
  /// In en, this message translates to:
  /// **'Import paste'**
  String get emberOpenvpnPagesImportPaste;

  /// No description provided for @emberOpenvpnPagesImported.
  ///
  /// In en, this message translates to:
  /// **'Imported {name}'**
  String emberOpenvpnPagesImported(String name);

  /// No description provided for @emberOpenvpnPagesImportedProfileS.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} imported profile(s)'**
  String emberOpenvpnPagesImportedProfileS(String latDigits);

  /// No description provided for @emberOpenvpnPagesImportedProfileSOpenvpn.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} imported profile(s). OpenVPN is a plain client — import your own .ovpn files in the Servers tab.'**
  String emberOpenvpnPagesImportedProfileSOpenvpn(String latDigits);

  /// No description provided for @emberOpenvpnPagesIpv6IsNotCaptured.
  ///
  /// In en, this message translates to:
  /// **'IPv6 is not captured by this session — IPv6 traffic stays outside the tunnel and keeps your current IP address.'**
  String get emberOpenvpnPagesIpv6IsNotCaptured;

  /// No description provided for @emberOpenvpnPagesItStoppedAtStage.
  ///
  /// In en, this message translates to:
  /// **'It stopped at stage \"{lastStage}\" with no clean shutdown — the full trail is in the engine log.'**
  String emberOpenvpnPagesItStoppedAtStage(String lastStage);

  /// No description provided for @emberOpenvpnPagesKillSwitchHoldingThe.
  ///
  /// In en, this message translates to:
  /// **'Kill switch holding: the session dropped, and its tunnel is being held so traffic stays blocked instead of going direct. Reconnect or disconnect to clear it.'**
  String get emberOpenvpnPagesKillSwitchHoldingThe;

  /// No description provided for @emberOpenvpnPagesLastSessionEndedUnexpectedly.
  ///
  /// In en, this message translates to:
  /// **'Last session ended unexpectedly'**
  String get emberOpenvpnPagesLastSessionEndedUnexpectedly;

  /// No description provided for @emberOpenvpnPagesLastSessionStage.
  ///
  /// In en, this message translates to:
  /// **'Last session stage: {lastStage}{value}'**
  String emberOpenvpnPagesLastSessionStage(String lastStage, String value);

  /// No description provided for @emberOpenvpnPagesMeasureLatency.
  ///
  /// In en, this message translates to:
  /// **'Measure latency'**
  String get emberOpenvpnPagesMeasureLatency;

  /// No description provided for @emberOpenvpnPagesNoProfileMatchesThe.
  ///
  /// In en, this message translates to:
  /// **'No profile matches the search.'**
  String get emberOpenvpnPagesNoProfileMatchesThe;

  /// No description provided for @emberOpenvpnPagesNoProfileSelected.
  ///
  /// In en, this message translates to:
  /// **'No profile selected.'**
  String get emberOpenvpnPagesNoProfileSelected;

  /// No description provided for @emberOpenvpnPagesNoProfilesYetImport.
  ///
  /// In en, this message translates to:
  /// **'No profiles yet — import a .ovpn file to get started.'**
  String get emberOpenvpnPagesNoProfilesYetImport;

  /// No description provided for @emberOpenvpnPagesNoSavedCredentialsFor.
  ///
  /// In en, this message translates to:
  /// **'No saved credentials for this profile.'**
  String get emberOpenvpnPagesNoSavedCredentialsFor;

  /// No description provided for @emberOpenvpnPagesNotHonouredOnA.
  ///
  /// In en, this message translates to:
  /// **'Not honoured on a phone: {value}'**
  String emberOpenvpnPagesNotHonouredOnA(String value);

  /// No description provided for @emberOpenvpnPagesOpenvpn.
  ///
  /// In en, this message translates to:
  /// **'OpenVPN'**
  String get emberOpenvpnPagesOpenvpn;

  /// No description provided for @emberOpenvpnPagesOpenvpnHereIsA.
  ///
  /// In en, this message translates to:
  /// **'OpenVPN here is a plain client for your own .ovpn profiles — manage them and their saved credentials in the Servers tab.'**
  String get emberOpenvpnPagesOpenvpnHereIsA;

  /// No description provided for @emberOpenvpnPagesOpenvpnLogs.
  ///
  /// In en, this message translates to:
  /// **'OpenVPN logs'**
  String get emberOpenvpnPagesOpenvpnLogs;

  /// No description provided for @emberOpenvpnPagesOpenvpnProfiles.
  ///
  /// In en, this message translates to:
  /// **'OpenVPN profiles'**
  String get emberOpenvpnPagesOpenvpnProfiles;

  /// No description provided for @emberOpenvpnPagesPasteAOvpnProfile.
  ///
  /// In en, this message translates to:
  /// **'Paste a .ovpn profile'**
  String get emberOpenvpnPagesPasteAOvpnProfile;

  /// No description provided for @emberOpenvpnPagesProfile.
  ///
  /// In en, this message translates to:
  /// **'Profile: {name}'**
  String emberOpenvpnPagesProfile(String name);

  /// No description provided for @emberOpenvpnPagesProfileName.
  ///
  /// In en, this message translates to:
  /// **'Profile name'**
  String get emberOpenvpnPagesProfileName;

  /// No description provided for @emberOpenvpnPagesProfiles.
  ///
  /// In en, this message translates to:
  /// **'Profiles'**
  String get emberOpenvpnPagesProfiles;

  /// No description provided for @emberOpenvpnPagesRemoveSaved.
  ///
  /// In en, this message translates to:
  /// **'Remove saved'**
  String get emberOpenvpnPagesRemoveSaved;

  /// No description provided for @emberOpenvpnPagesRenameProfile.
  ///
  /// In en, this message translates to:
  /// **'Rename profile'**
  String get emberOpenvpnPagesRenameProfile;

  /// No description provided for @emberOpenvpnPagesSaveOnThisDevice.
  ///
  /// In en, this message translates to:
  /// **'Save on this device (keystore)'**
  String get emberOpenvpnPagesSaveOnThisDevice;

  /// No description provided for @emberOpenvpnPagesSavedCredentials.
  ///
  /// In en, this message translates to:
  /// **'Saved credentials'**
  String get emberOpenvpnPagesSavedCredentials;

  /// No description provided for @emberOpenvpnPagesSavedCredentialsCouldNot.
  ///
  /// In en, this message translates to:
  /// **'Saved credentials could not be read on this device. Set them again to replace the entry.'**
  String get emberOpenvpnPagesSavedCredentialsCouldNot;

  /// No description provided for @emberOpenvpnPagesSavedCredentialsRemovedFor.
  ///
  /// In en, this message translates to:
  /// **'Saved credentials removed for {name}'**
  String emberOpenvpnPagesSavedCredentialsRemovedFor(String name);

  /// No description provided for @emberOpenvpnPagesSearchProfiles.
  ///
  /// In en, this message translates to:
  /// **'Search profiles'**
  String get emberOpenvpnPagesSearchProfiles;

  /// No description provided for @emberOpenvpnPagesSessionTrail.
  ///
  /// In en, this message translates to:
  /// **'Session trail'**
  String get emberOpenvpnPagesSessionTrail;

  /// No description provided for @emberOpenvpnPagesSetCredentials.
  ///
  /// In en, this message translates to:
  /// **'Set credentials'**
  String get emberOpenvpnPagesSetCredentials;

  /// No description provided for @emberOpenvpnPagesStatus.
  ///
  /// In en, this message translates to:
  /// **'Status'**
  String get emberOpenvpnPagesStatus;

  /// No description provided for @emberOpenvpnPagesThatProfileCouldNot.
  ///
  /// In en, this message translates to:
  /// **'that profile could not be imported'**
  String get emberOpenvpnPagesThatProfileCouldNot;

  /// No description provided for @emberOpenvpnPagesThatTextIsNot.
  ///
  /// In en, this message translates to:
  /// **'that text is not an OpenVPN client profile'**
  String get emberOpenvpnPagesThatTextIsNot;

  /// No description provided for @emberOpenvpnPagesTheCoreRejectedIt.
  ///
  /// In en, this message translates to:
  /// **'the core rejected it'**
  String get emberOpenvpnPagesTheCoreRejectedIt;

  /// No description provided for @emberOpenvpnPagesTheLogsCouldNot.
  ///
  /// In en, this message translates to:
  /// **'The logs could not be loaded.'**
  String get emberOpenvpnPagesTheLogsCouldNot;

  /// No description provided for @emberOpenvpnPagesTheOpenvpnCoreIs.
  ///
  /// In en, this message translates to:
  /// **'The OpenVPN core is not included in this build (it ships for arm64 phones).'**
  String get emberOpenvpnPagesTheOpenvpnCoreIs;

  /// No description provided for @emberOpenvpnPagesTheOpenvpnEngineFailed.
  ///
  /// In en, this message translates to:
  /// **'The OpenVPN engine failed'**
  String get emberOpenvpnPagesTheOpenvpnEngineFailed;

  /// No description provided for @emberOpenvpnPagesTheSavedCredentialsCould.
  ///
  /// In en, this message translates to:
  /// **'The saved credentials could not be read on this device — enter them again to replace them.'**
  String get emberOpenvpnPagesTheSavedCredentialsCould;

  /// No description provided for @emberOpenvpnPagesTheSavedCredentialsFor.
  ///
  /// In en, this message translates to:
  /// **'The saved credentials for {name} did not work. Re-enter them? The saved pair is replaced.'**
  String emberOpenvpnPagesTheSavedCredentialsFor(String name);

  /// No description provided for @emberOpenvpnPagesTheServerRejectedThe.
  ///
  /// In en, this message translates to:
  /// **'The server rejected the saved password'**
  String get emberOpenvpnPagesTheServerRejectedThe;

  /// No description provided for @emberOpenvpnPagesUsernameEmail.
  ///
  /// In en, this message translates to:
  /// **'Username / email'**
  String get emberOpenvpnPagesUsernameEmail;

  /// No description provided for @emberOpenvpnPagesYourOwnOvpnProfiles.
  ///
  /// In en, this message translates to:
  /// **'Your own .ovpn profiles — import one, tap to select, connect from Home. Long-press a profile to manage its saved credentials.'**
  String get emberOpenvpnPagesYourOwnOvpnProfiles;

  /// No description provided for @emberOpenvpnPagesYourOwnProfiles.
  ///
  /// In en, this message translates to:
  /// **'Your own profiles'**
  String get emberOpenvpnPagesYourOwnProfiles;

  /// No description provided for @emberPsiphonPagesAddCdnEdge.
  ///
  /// In en, this message translates to:
  /// **'Add CDN edge'**
  String get emberPsiphonPagesAddCdnEdge;

  /// No description provided for @emberPsiphonPagesAddCustomEdge.
  ///
  /// In en, this message translates to:
  /// **'Add custom edge'**
  String get emberPsiphonPagesAddCustomEdge;

  /// No description provided for @emberPsiphonPagesAggressiveTunnelEstablishmentAttempts.
  ///
  /// In en, this message translates to:
  /// **'Aggressive tunnel establishment attempts'**
  String get emberPsiphonPagesAggressiveTunnelEstablishmentAttempts;

  /// No description provided for @emberPsiphonPagesBridgeMode.
  ///
  /// In en, this message translates to:
  /// **'Bridge mode'**
  String get emberPsiphonPagesBridgeMode;

  /// No description provided for @emberPsiphonPagesBridgesOnly.
  ///
  /// In en, this message translates to:
  /// **'Bridges only'**
  String get emberPsiphonPagesBridgesOnly;

  /// No description provided for @emberPsiphonPagesCdnEdges.
  ///
  /// In en, this message translates to:
  /// **'CDN edges'**
  String get emberPsiphonPagesCdnEdges;

  /// No description provided for @emberPsiphonPagesCdnFronting.
  ///
  /// In en, this message translates to:
  /// **'CDN fronting'**
  String get emberPsiphonPagesCdnFronting;

  /// No description provided for @emberPsiphonPagesChainThroughTheUpstream.
  ///
  /// In en, this message translates to:
  /// **'Chain through the upstream proxy set below'**
  String get emberPsiphonPagesChainThroughTheUpstream;

  /// No description provided for @emberPsiphonPagesConnectionMethod.
  ///
  /// In en, this message translates to:
  /// **'Connection method'**
  String get emberPsiphonPagesConnectionMethod;

  /// No description provided for @emberPsiphonPagesConnectionStrategy.
  ///
  /// In en, this message translates to:
  /// **'Connection strategy'**
  String get emberPsiphonPagesConnectionStrategy;

  /// No description provided for @emberPsiphonPagesCustomEdgesAreTest.
  ///
  /// In en, this message translates to:
  /// **'Custom edges are test-only'**
  String get emberPsiphonPagesCustomEdgesAreTest;

  /// No description provided for @emberPsiphonPagesCustomTestOnlySni.
  ///
  /// In en, this message translates to:
  /// **'custom · test only · SNI {value}'**
  String emberPsiphonPagesCustomTestOnlySni(String value);

  /// No description provided for @emberPsiphonPagesDeleteTheSavedPsiphon.
  ///
  /// In en, this message translates to:
  /// **'Delete the saved Psiphon logs?'**
  String get emberPsiphonPagesDeleteTheSavedPsiphon;

  /// No description provided for @emberPsiphonPagesDisableTimeouts.
  ///
  /// In en, this message translates to:
  /// **'Disable timeouts'**
  String get emberPsiphonPagesDisableTimeouts;

  /// No description provided for @emberPsiphonPagesEachEntryIsTested.
  ///
  /// In en, this message translates to:
  /// **'Each entry is tested with a real TCP + TLS handshake; the number is that handshake\'s latency. Only built-in Akamai/Fastly edges feed the core — custom edges are a test-only watchlist.'**
  String get emberPsiphonPagesEachEntryIsTested;

  /// No description provided for @emberPsiphonPagesEdges.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} edges'**
  String emberPsiphonPagesEdges(String latDigits);

  /// No description provided for @emberPsiphonPagesEnginePsiphon.
  ///
  /// In en, this message translates to:
  /// **'ENGINE · PSIPHON'**
  String get emberPsiphonPagesEnginePsiphon;

  /// No description provided for @emberPsiphonPagesEveryProtocolDirectNo.
  ///
  /// In en, this message translates to:
  /// **'Every protocol, direct — no fronting, no in-proxy'**
  String get emberPsiphonPagesEveryProtocolDirectNo;

  /// No description provided for @emberPsiphonPagesExitRegion.
  ///
  /// In en, this message translates to:
  /// **'Exit Region'**
  String get emberPsiphonPagesExitRegion;

  /// No description provided for @emberPsiphonPagesFeedTheFastestReachable.
  ///
  /// In en, this message translates to:
  /// **'Feed the fastest reachable edges to the core'**
  String get emberPsiphonPagesFeedTheFastestReachable;

  /// No description provided for @emberPsiphonPagesFrontedMeekAimedAt.
  ///
  /// In en, this message translates to:
  /// **'Fronted meek aimed at the tested clean edge IPs'**
  String get emberPsiphonPagesFrontedMeekAimedAt;

  /// No description provided for @emberPsiphonPagesIpOrHostname.
  ///
  /// In en, this message translates to:
  /// **'IP or hostname'**
  String get emberPsiphonPagesIpOrHostname;

  /// No description provided for @emberPsiphonPagesLastWinnerOnThis.
  ///
  /// In en, this message translates to:
  /// **'Last winner on this network: {psiphonMethodName}'**
  String emberPsiphonPagesLastWinnerOnThis(String psiphonMethodName);

  /// No description provided for @emberPsiphonPagesMeekThroughCdnFront.
  ///
  /// In en, this message translates to:
  /// **'Meek through CDN front domains, with scanned + tested edges'**
  String get emberPsiphonPagesMeekThroughCdnFront;

  /// No description provided for @emberPsiphonPagesNoBridges.
  ///
  /// In en, this message translates to:
  /// **'No bridges'**
  String get emberPsiphonPagesNoBridges;

  /// No description provided for @emberPsiphonPagesNoEdgesYetThe.
  ///
  /// In en, this message translates to:
  /// **'No edges yet — the built-in list loads with the engine, or add a custom edge below.'**
  String get emberPsiphonPagesNoEdgesYetThe;

  /// No description provided for @emberPsiphonPagesOnlyThroughYourPaired.
  ///
  /// In en, this message translates to:
  /// **'Only through your paired personal Conduit station'**
  String get emberPsiphonPagesOnlyThroughYourPaired;

  /// No description provided for @emberPsiphonPagesPaired.
  ///
  /// In en, this message translates to:
  /// **'Paired: {value}'**
  String emberPsiphonPagesPaired(String value);

  /// No description provided for @emberPsiphonPagesPasteAFriendS.
  ///
  /// In en, this message translates to:
  /// **'Paste a friend\'s psiphon://pair/ link to use their private Conduit station.'**
  String get emberPsiphonPagesPasteAFriendS;

  /// No description provided for @emberPsiphonPagesPersonalConduitPairing.
  ///
  /// In en, this message translates to:
  /// **'Personal Conduit pairing'**
  String get emberPsiphonPagesPersonalConduitPairing;

  /// No description provided for @emberPsiphonPagesPinThisEdge.
  ///
  /// In en, this message translates to:
  /// **'Pin this edge'**
  String get emberPsiphonPagesPinThisEdge;

  /// No description provided for @emberPsiphonPagesProbeTheEdgeList.
  ///
  /// In en, this message translates to:
  /// **'Probe the edge list with a TLS handshake at connect, so fresh results feed the core'**
  String get emberPsiphonPagesProbeTheEdgeList;

  /// No description provided for @emberPsiphonPagesPsiphon.
  ///
  /// In en, this message translates to:
  /// **'Psiphon'**
  String get emberPsiphonPagesPsiphon;

  /// No description provided for @emberPsiphonPagesPublicShirokhorshidServerSet.
  ///
  /// In en, this message translates to:
  /// **'Public Shirokhorshid server set instead of the built-in one'**
  String get emberPsiphonPagesPublicShirokhorshidServerSet;

  /// No description provided for @emberPsiphonPagesRemoveEdge.
  ///
  /// In en, this message translates to:
  /// **'Remove edge?'**
  String get emberPsiphonPagesRemoveEdge;

  /// No description provided for @emberPsiphonPagesRemovePairing.
  ///
  /// In en, this message translates to:
  /// **'Remove pairing'**
  String get emberPsiphonPagesRemovePairing;

  /// No description provided for @emberPsiphonPagesRemoveTheCustomEdge.
  ///
  /// In en, this message translates to:
  /// **'Remove the custom edge {value}?'**
  String emberPsiphonPagesRemoveTheCustomEdge(String value);

  /// No description provided for @emberPsiphonPagesSavePairing.
  ///
  /// In en, this message translates to:
  /// **'Save pairing'**
  String get emberPsiphonPagesSavePairing;

  /// No description provided for @emberPsiphonPagesScanCdnEdgesBefore.
  ///
  /// In en, this message translates to:
  /// **'Scan CDN edges before connecting'**
  String get emberPsiphonPagesScanCdnEdgesBefore;

  /// No description provided for @emberPsiphonPagesScannedTestedEdgesCarry.
  ///
  /// In en, this message translates to:
  /// **'Scanned + tested edges carry the fronted rung'**
  String get emberPsiphonPagesScannedTestedEdgesCarry;

  /// No description provided for @emberPsiphonPagesShiroBootstrap.
  ///
  /// In en, this message translates to:
  /// **'Shiro bootstrap'**
  String get emberPsiphonPagesShiroBootstrap;

  /// No description provided for @emberPsiphonPagesSlowerAttemptsFewerEarly.
  ///
  /// In en, this message translates to:
  /// **'Slower attempts, fewer early give-ups'**
  String get emberPsiphonPagesSlowerAttemptsFewerEarly;

  /// No description provided for @emberPsiphonPagesSni.
  ///
  /// In en, this message translates to:
  /// **'{value} · SNI {value2}'**
  String emberPsiphonPagesSni(String value, String value2);

  /// No description provided for @emberPsiphonPagesSniHostname.
  ///
  /// In en, this message translates to:
  /// **'SNI hostname'**
  String get emberPsiphonPagesSniHostname;

  /// No description provided for @emberPsiphonPagesSocks12700.
  ///
  /// In en, this message translates to:
  /// **'SOCKS 127.0.0.1:{latDigits}'**
  String emberPsiphonPagesSocks12700(String latDigits);

  /// No description provided for @emberPsiphonPagesStrongMode.
  ///
  /// In en, this message translates to:
  /// **'Strong mode'**
  String get emberPsiphonPagesStrongMode;

  /// No description provided for @emberPsiphonPagesTestAll.
  ///
  /// In en, this message translates to:
  /// **'Test all'**
  String get emberPsiphonPagesTestAll;

  /// No description provided for @emberPsiphonPagesThisIsNotA.
  ///
  /// In en, this message translates to:
  /// **'This is not a Conduit pairing link — it starts with psiphon://pair/'**
  String get emberPsiphonPagesThisIsNotA;

  /// No description provided for @emberPsiphonPagesTriesEachMethodIn.
  ///
  /// In en, this message translates to:
  /// **'Tries each method in order; the winner on this network goes first next time'**
  String get emberPsiphonPagesTriesEachMethodIn;

  /// No description provided for @emberPsiphonPagesTunnelThroughOtherUsers.
  ///
  /// In en, this message translates to:
  /// **'Tunnel through other users\' Conduit stations (WebRTC)'**
  String get emberPsiphonPagesTunnelThroughOtherUsers;

  /// No description provided for @emberPsiphonPagesUseFastestAutomatically.
  ///
  /// In en, this message translates to:
  /// **'Use fastest automatically'**
  String get emberPsiphonPagesUseFastestAutomatically;

  /// No description provided for @emberRegionhopPageBridgeCredentials.
  ///
  /// In en, this message translates to:
  /// **'Bridge credentials'**
  String get emberRegionhopPageBridgeCredentials;

  /// No description provided for @emberRegionhopPageConnectToPanel.
  ///
  /// In en, this message translates to:
  /// **'Connect to panel'**
  String get emberRegionhopPageConnectToPanel;

  /// No description provided for @emberRegionhopPageConnected.
  ///
  /// In en, this message translates to:
  /// **'CONNECTED · {value}'**
  String emberRegionhopPageConnected(String value);

  /// No description provided for @emberRegionhopPageCouldNotLoadThe.
  ///
  /// In en, this message translates to:
  /// **'Could not load the locations — {value}'**
  String emberRegionhopPageCouldNotLoadThe(String value);

  /// No description provided for @emberRegionhopPageEditPanelDetails.
  ///
  /// In en, this message translates to:
  /// **'Edit panel details'**
  String get emberRegionhopPageEditPanelDetails;

  /// No description provided for @emberRegionhopPageExit.
  ///
  /// In en, this message translates to:
  /// **'Exit {ip}'**
  String emberRegionhopPageExit(String ip);

  /// No description provided for @emberRegionhopPageExit2.
  ///
  /// In en, this message translates to:
  /// **'Exit {exitRegion}'**
  String emberRegionhopPageExit2(String exitRegion);

  /// No description provided for @emberRegionhopPageLoadingLocations.
  ///
  /// In en, this message translates to:
  /// **'LOADING LOCATIONS'**
  String get emberRegionhopPageLoadingLocations;

  /// No description provided for @emberRegionhopPageNoExitMeasuredYet.
  ///
  /// In en, this message translates to:
  /// **'No exit measured yet'**
  String get emberRegionhopPageNoExitMeasuredYet;

  /// No description provided for @emberRegionhopPageNoLocationsOnThis.
  ///
  /// In en, this message translates to:
  /// **'No locations on this panel yet — add them in the web panel.'**
  String get emberRegionhopPageNoLocationsOnThis;

  /// No description provided for @emberRegionhopPageOneLinePerLocation.
  ///
  /// In en, this message translates to:
  /// **'One line per location: name port user password'**
  String get emberRegionhopPageOneLinePerLocation;

  /// No description provided for @emberRegionhopPagePanel.
  ///
  /// In en, this message translates to:
  /// **'PANEL · {latDigits} {value}'**
  String emberRegionhopPagePanel(String latDigits, String value);

  /// No description provided for @emberRegionhopPagePanelNotConnected.
  ///
  /// In en, this message translates to:
  /// **'PANEL · NOT CONNECTED'**
  String get emberRegionhopPagePanelNotConnected;

  /// No description provided for @emberRegionhopPagePanelPassword.
  ///
  /// In en, this message translates to:
  /// **'Panel password'**
  String get emberRegionhopPagePanelPassword;

  /// No description provided for @emberRegionhopPagePanelUnreachable.
  ///
  /// In en, this message translates to:
  /// **'PANEL UNREACHABLE'**
  String get emberRegionhopPagePanelUnreachable;

  /// No description provided for @emberRegionhopPagePanelUrl.
  ///
  /// In en, this message translates to:
  /// **'Panel URL'**
  String get emberRegionhopPagePanelUrl;

  /// No description provided for @emberRegionhopPageRegionhop.
  ///
  /// In en, this message translates to:
  /// **'RegionHop'**
  String get emberRegionhopPageRegionhop;

  /// No description provided for @emberRegionhopPageRegionhopIsYourOwn.
  ///
  /// In en, this message translates to:
  /// **'RegionHop is your own server’s Psiphon exits: each location is a tunnel on the server, reached through an authenticated relay on the same box. Nothing here contacts the panel until you tap Connect.'**
  String get emberRegionhopPageRegionhopIsYourOwn;

  /// No description provided for @emberRegionhopPageSelfHostedPsiphonPanel.
  ///
  /// In en, this message translates to:
  /// **'Self-hosted Psiphon panel'**
  String get emberRegionhopPageSelfHostedPsiphonPanel;

  /// No description provided for @emberRegionhopPageTheFullPanelAddress.
  ///
  /// In en, this message translates to:
  /// **'The full panel address, including its path'**
  String get emberRegionhopPageTheFullPanelAddress;

  /// No description provided for @emberRegionhopPageThePanelReportedToo.
  ///
  /// In en, this message translates to:
  /// **'the panel reported too many login attempts'**
  String get emberRegionhopPageThePanelReportedToo;

  /// No description provided for @emberRegionhopPageTheTunnelIsUp.
  ///
  /// In en, this message translates to:
  /// **'The tunnel is up but the relay did not answer — check regionhop-relay@{name} on the server.'**
  String emberRegionhopPageTheTunnelIsUp(String name);

  /// No description provided for @emberUrnetworkEnginePagesAccount.
  ///
  /// In en, this message translates to:
  /// **'Account: {label}{value}'**
  String emberUrnetworkEnginePagesAccount(String label, String value);

  /// No description provided for @emberUrnetworkEnginePagesAppliesToTheNext.
  ///
  /// In en, this message translates to:
  /// **'Applies to the next connect'**
  String get emberUrnetworkEnginePagesAppliesToTheNext;

  /// No description provided for @emberUrnetworkEnginePagesBestAvailableIsThe.
  ///
  /// In en, this message translates to:
  /// **'Best Available is the default'**
  String get emberUrnetworkEnginePagesBestAvailableIsThe;

  /// No description provided for @emberUrnetworkEnginePagesBestAvailableUrnetworkPicks.
  ///
  /// In en, this message translates to:
  /// **'Best Available — URnetwork picks the strongest exit itself.'**
  String get emberUrnetworkEnginePagesBestAvailableUrnetworkPicks;

  /// No description provided for @emberUrnetworkEnginePagesConnected.
  ///
  /// In en, this message translates to:
  /// **'Connected{value}'**
  String emberUrnetworkEnginePagesConnected(String value);

  /// No description provided for @emberUrnetworkEnginePagesConnectsWith.
  ///
  /// In en, this message translates to:
  /// **'Connects with: {label}'**
  String emberUrnetworkEnginePagesConnectsWith(String label);

  /// No description provided for @emberUrnetworkEnginePagesDeleteTheSavedUrnetwork.
  ///
  /// In en, this message translates to:
  /// **'Delete the saved URnetwork logs?'**
  String get emberUrnetworkEnginePagesDeleteTheSavedUrnetwork;

  /// No description provided for @emberUrnetworkEnginePagesEngine.
  ///
  /// In en, this message translates to:
  /// **'Engine'**
  String get emberUrnetworkEnginePagesEngine;

  /// No description provided for @emberUrnetworkEnginePagesLoadingLocations.
  ///
  /// In en, this message translates to:
  /// **'Loading locations…'**
  String get emberUrnetworkEnginePagesLoadingLocations;

  /// No description provided for @emberUrnetworkEnginePagesLocation.
  ///
  /// In en, this message translates to:
  /// **'Location: {reqName}'**
  String emberUrnetworkEnginePagesLocation(String reqName);

  /// No description provided for @emberUrnetworkEnginePagesLocation2.
  ///
  /// In en, this message translates to:
  /// **'Location'**
  String get emberUrnetworkEnginePagesLocation2;

  /// No description provided for @emberUrnetworkEnginePagesLocation3.
  ///
  /// In en, this message translates to:
  /// **'Location: {locationName}'**
  String emberUrnetworkEnginePagesLocation3(String locationName);

  /// No description provided for @emberUrnetworkEnginePagesLocationBestAvailable.
  ///
  /// In en, this message translates to:
  /// **'Location: Best Available'**
  String get emberUrnetworkEnginePagesLocationBestAvailable;

  /// No description provided for @emberUrnetworkEnginePagesNoAccountYetAccounts.
  ///
  /// In en, this message translates to:
  /// **'No account yet. Accounts and hosted proxies live on the URnetwork page in Settings.'**
  String get emberUrnetworkEnginePagesNoAccountYetAccounts;

  /// No description provided for @emberUrnetworkEnginePagesNoLogsYet.
  ///
  /// In en, this message translates to:
  /// **'No logs yet.'**
  String get emberUrnetworkEnginePagesNoLogsYet;

  /// No description provided for @emberUrnetworkEnginePagesNoUrnetworkAccountAdd.
  ///
  /// In en, this message translates to:
  /// **'No URnetwork account — add one under Settings → URnetwork.'**
  String get emberUrnetworkEnginePagesNoUrnetworkAccountAdd;

  /// No description provided for @emberUrnetworkEnginePagesNoUrnetworkAccountYet.
  ///
  /// In en, this message translates to:
  /// **'No URnetwork account yet — add one under Settings → URnetwork.'**
  String get emberUrnetworkEnginePagesNoUrnetworkAccountYet;

  /// No description provided for @emberUrnetworkEnginePagesProviders.
  ///
  /// In en, this message translates to:
  /// **'Providers: {latDigits}'**
  String emberUrnetworkEnginePagesProviders(String latDigits);

  /// No description provided for @emberUrnetworkEnginePagesTheStrongestExitChosen.
  ///
  /// In en, this message translates to:
  /// **'The strongest exit, chosen by URnetwork'**
  String get emberUrnetworkEnginePagesTheStrongestExitChosen;

  /// No description provided for @emberUrnetworkEnginePagesTheUrnetworkCoreIs.
  ///
  /// In en, this message translates to:
  /// **'The URnetwork core is not included in this build (it ships for arm64 phones).'**
  String get emberUrnetworkEnginePagesTheUrnetworkCoreIs;

  /// No description provided for @emberUrnetworkEnginePagesTheUrnetworkEngineFailed.
  ///
  /// In en, this message translates to:
  /// **'The URnetwork engine failed to start'**
  String get emberUrnetworkEnginePagesTheUrnetworkEngineFailed;

  /// No description provided for @emberUrnetworkEnginePagesUrnetworkLogs.
  ///
  /// In en, this message translates to:
  /// **'URnetwork logs'**
  String get emberUrnetworkEnginePagesUrnetworkLogs;

  /// No description provided for @emberUrnetworkPageAddAccount.
  ///
  /// In en, this message translates to:
  /// **'Add account'**
  String get emberUrnetworkPageAddAccount;

  /// No description provided for @emberUrnetworkPageAddProxy.
  ///
  /// In en, this message translates to:
  /// **'Add proxy'**
  String get emberUrnetworkPageAddProxy;

  /// No description provided for @emberUrnetworkPageAnyProviderOnThe.
  ///
  /// In en, this message translates to:
  /// **'Any provider on the network'**
  String get emberUrnetworkPageAnyProviderOnThe;

  /// No description provided for @emberUrnetworkPageApiKey.
  ///
  /// In en, this message translates to:
  /// **'API key'**
  String get emberUrnetworkPageApiKey;

  /// No description provided for @emberUrnetworkPageApiKeyUrn.
  ///
  /// In en, this message translates to:
  /// **'API key (urn_…)'**
  String get emberUrnetworkPageApiKeyUrn;

  /// No description provided for @emberUrnetworkPageBalanceLeft.
  ///
  /// In en, this message translates to:
  /// **'Balance · {urFormatBytes} left'**
  String emberUrnetworkPageBalanceLeft(String urFormatBytes);

  /// No description provided for @emberUrnetworkPageBestAvailable.
  ///
  /// In en, this message translates to:
  /// **'Best available'**
  String get emberUrnetworkPageBestAvailable;

  /// No description provided for @emberUrnetworkPageConfigs.
  ///
  /// In en, this message translates to:
  /// **'{profileCount} configs'**
  String emberUrnetworkPageConfigs(String profileCount);

  /// No description provided for @emberUrnetworkPageDeleteProxy.
  ///
  /// In en, this message translates to:
  /// **'Delete proxy'**
  String get emberUrnetworkPageDeleteProxy;

  /// No description provided for @emberUrnetworkPageDeleteThisHostedProxy.
  ///
  /// In en, this message translates to:
  /// **'Delete this hosted proxy from the account? Its profiles are removed and the proxy stops working everywhere it was used.'**
  String get emberUrnetworkPageDeleteThisHostedProxy;

  /// No description provided for @emberUrnetworkPageExitReplacing.
  ///
  /// In en, this message translates to:
  /// **'exit replacing'**
  String get emberUrnetworkPageExitReplacing;

  /// No description provided for @emberUrnetworkPageLabelOptional.
  ///
  /// In en, this message translates to:
  /// **'Label (optional)'**
  String get emberUrnetworkPageLabelOptional;

  /// No description provided for @emberUrnetworkPageLeft.
  ///
  /// In en, this message translates to:
  /// **'{label} · {urFormatBytes} left{value}'**
  String emberUrnetworkPageLeft(
    String label,
    String urFormatBytes,
    String value,
  );

  /// No description provided for @emberUrnetworkPageNewHostedProxy.
  ///
  /// In en, this message translates to:
  /// **'New hosted proxy'**
  String get emberUrnetworkPageNewHostedProxy;

  /// No description provided for @emberUrnetworkPageNoConfigsYet.
  ///
  /// In en, this message translates to:
  /// **'No configs yet'**
  String get emberUrnetworkPageNoConfigsYet;

  /// No description provided for @emberUrnetworkPageNoHostedProxiesOn.
  ///
  /// In en, this message translates to:
  /// **'No hosted proxies on this account yet — add one to get its configs.'**
  String get emberUrnetworkPageNoHostedProxiesOn;

  /// No description provided for @emberUrnetworkPageNoUrnetworkAccountsYet.
  ///
  /// In en, this message translates to:
  /// **'No URnetwork accounts yet. Add an account with its API key and its hosted proxies appear as configs, named by their exit country.'**
  String get emberUrnetworkPageNoUrnetworkAccountsYet;

  /// No description provided for @emberUrnetworkPageNotRefreshedYet.
  ///
  /// In en, this message translates to:
  /// **'Not refreshed yet'**
  String get emberUrnetworkPageNotRefreshedYet;

  /// No description provided for @emberUrnetworkPageOneProvideru2019sExitYours.
  ///
  /// In en, this message translates to:
  /// **'One provider’s exit, yours alone, reporting its country. Off: a shared exit in the country.'**
  String get emberUrnetworkPageOneProvideru2019sExitYours;

  /// No description provided for @emberUrnetworkPageProviders.
  ///
  /// In en, this message translates to:
  /// **'{providerCount} providers'**
  String emberUrnetworkPageProviders(String providerCount);

  /// No description provided for @emberUrnetworkPageRefreshed.
  ///
  /// In en, this message translates to:
  /// **'Refreshed {_timeOf}'**
  String emberUrnetworkPageRefreshed(String _timeOf);

  /// No description provided for @emberUrnetworkPageRemoveAccount.
  ///
  /// In en, this message translates to:
  /// **'Remove account'**
  String get emberUrnetworkPageRemoveAccount;

  /// No description provided for @emberUrnetworkPageRemoveItsApiKey.
  ///
  /// In en, this message translates to:
  /// **'Remove {displayName}? Its API key is deleted from the vault and its managed profiles are removed. The account itself at URnetwork is not touched.'**
  String emberUrnetworkPageRemoveItsApiKey(String displayName);

  /// No description provided for @emberUrnetworkPageResidentialExitsFromYour.
  ///
  /// In en, this message translates to:
  /// **'Residential exits from your URnetwork accounts'**
  String get emberUrnetworkPageResidentialExitsFromYour;

  /// No description provided for @emberUrnetworkPageSharedExit.
  ///
  /// In en, this message translates to:
  /// **'Shared exit'**
  String get emberUrnetworkPageSharedExit;

  /// No description provided for @emberUrnetworkPageTheKeyIsStored.
  ///
  /// In en, this message translates to:
  /// **'The key is stored in the device vault only — never in the app’s settings or backups.'**
  String get emberUrnetworkPageTheKeyIsStored;

  /// No description provided for @emberUrnetworkPageUniqueExit.
  ///
  /// In en, this message translates to:
  /// **'unique exit'**
  String get emberUrnetworkPageUniqueExit;

  /// No description provided for @emberUrnetworkPageUniqueExitUrPro.
  ///
  /// In en, this message translates to:
  /// **'Unique exit (UR Pro)'**
  String get emberUrnetworkPageUniqueExitUrPro;

  /// No description provided for @emberUrnetworkPageUrPro.
  ///
  /// In en, this message translates to:
  /// **'UR Pro'**
  String get emberUrnetworkPageUrPro;

  /// No description provided for @emberUrnetworkPageUrnetwork.
  ///
  /// In en, this message translates to:
  /// **'URnetwork'**
  String get emberUrnetworkPageUrnetwork;

  /// No description provided for @emberUrnetworkPageUrnetworkAnsweredInAn.
  ///
  /// In en, this message translates to:
  /// **'URnetwork answered in an unexpected way.'**
  String get emberUrnetworkPageUrnetworkAnsweredInAn;

  /// No description provided for @emberUrnetworkPageWaitingForAnExit.
  ///
  /// In en, this message translates to:
  /// **'waiting for an exit'**
  String get emberUrnetworkPageWaitingForAnExit;

  /// No description provided for @emberWarpSettingsPageAFreshWarpIdentity.
  ///
  /// In en, this message translates to:
  /// **'A fresh WARP identity is saved.'**
  String get emberWarpSettingsPageAFreshWarpIdentity;

  /// No description provided for @emberWarpSettingsPageAWarpIdentityIs.
  ///
  /// In en, this message translates to:
  /// **'A WARP identity is saved on this device. It is never re-registered silently — only the Renew button below replaces it.'**
  String get emberWarpSettingsPageAWarpIdentityIs;

  /// No description provided for @emberWarpSettingsPageChainExitShaping.
  ///
  /// In en, this message translates to:
  /// **'Chain exit shaping'**
  String get emberWarpSettingsPageChainExitShaping;

  /// No description provided for @emberWarpSettingsPageCoreLogTail.
  ///
  /// In en, this message translates to:
  /// **'Core log (tail)'**
  String get emberWarpSettingsPageCoreLogTail;

  /// No description provided for @emberWarpSettingsPageEchLookupResolverDoh.
  ///
  /// In en, this message translates to:
  /// **'ECH lookup resolver (DoH)'**
  String get emberWarpSettingsPageEchLookupResolverDoh;

  /// No description provided for @emberWarpSettingsPageEmberwarpSettings.
  ///
  /// In en, this message translates to:
  /// **'EmberWarp settings'**
  String get emberWarpSettingsPageEmberwarpSettings;

  /// No description provided for @emberWarpSettingsPageExitDialModeExact.
  ///
  /// In en, this message translates to:
  /// **'Exit dial mode (exact text)'**
  String get emberWarpSettingsPageExitDialModeExact;

  /// No description provided for @emberWarpSettingsPageExitFinalmaskJson.
  ///
  /// In en, this message translates to:
  /// **'Exit finalmask (JSON)'**
  String get emberWarpSettingsPageExitFinalmaskJson;

  /// No description provided for @emberWarpSettingsPageExitLocationEmptyAny.
  ///
  /// In en, this message translates to:
  /// **'Exit location (empty = any)'**
  String get emberWarpSettingsPageExitLocationEmptyAny;

  /// No description provided for @emberWarpSettingsPageFragmentTheFirstFlight.
  ///
  /// In en, this message translates to:
  /// **'Fragment the first flight (H2)'**
  String get emberWarpSettingsPageFragmentTheFirstFlight;

  /// No description provided for @emberWarpSettingsPageGatewayScan.
  ///
  /// In en, this message translates to:
  /// **'Gateway scan'**
  String get emberWarpSettingsPageGatewayScan;

  /// No description provided for @emberWarpSettingsPageGoolWgOverMasque.
  ///
  /// In en, this message translates to:
  /// **'Gool (WG over MASQUE)'**
  String get emberWarpSettingsPageGoolWgOverMasque;

  /// No description provided for @emberWarpSettingsPageHttp2Tcp.
  ///
  /// In en, this message translates to:
  /// **'HTTP/2 (TCP)'**
  String get emberWarpSettingsPageHttp2Tcp;

  /// No description provided for @emberWarpSettingsPageInTunnelDnsEmpty.
  ///
  /// In en, this message translates to:
  /// **'In-tunnel DNS (empty = core default)'**
  String get emberWarpSettingsPageInTunnelDnsEmpty;

  /// No description provided for @emberWarpSettingsPageIpVersion.
  ///
  /// In en, this message translates to:
  /// **'IP version'**
  String get emberWarpSettingsPageIpVersion;

  /// No description provided for @emberWarpSettingsPageKnownEndpoints.
  ///
  /// In en, this message translates to:
  /// **'Known endpoints'**
  String get emberWarpSettingsPageKnownEndpoints;

  /// No description provided for @emberWarpSettingsPageMasqueSni.
  ///
  /// In en, this message translates to:
  /// **'MASQUE SNI'**
  String get emberWarpSettingsPageMasqueSni;

  /// No description provided for @emberWarpSettingsPageMimMasqueOverMasque.
  ///
  /// In en, this message translates to:
  /// **'MiM (MASQUE over MASQUE)'**
  String get emberWarpSettingsPageMimMasqueOverMasque;

  /// No description provided for @emberWarpSettingsPageNoIdentityYetThe.
  ///
  /// In en, this message translates to:
  /// **'No identity yet: the first connect registers one anonymously with Cloudflare.'**
  String get emberWarpSettingsPageNoIdentityYetThe;

  /// No description provided for @emberWarpSettingsPagePinnedGatewayHostPort.
  ///
  /// In en, this message translates to:
  /// **'Pinned gateway (host:port, empty = scan)'**
  String get emberWarpSettingsPagePinnedGatewayHostPort;

  /// No description provided for @emberWarpSettingsPagePinningSetsTheGateway.
  ///
  /// In en, this message translates to:
  /// **'Pinning sets the gateway above; clearing it hands the search back to the core scan.'**
  String get emberWarpSettingsPagePinningSetsTheGateway;

  /// No description provided for @emberWarpSettingsPageQuicH3.
  ///
  /// In en, this message translates to:
  /// **'QUIC (H3)'**
  String get emberWarpSettingsPageQuicH3;

  /// No description provided for @emberWarpSettingsPageResetIdentity.
  ///
  /// In en, this message translates to:
  /// **'Reset identity'**
  String get emberWarpSettingsPageResetIdentity;

  /// No description provided for @emberWarpSettingsPageResetIdentity2.
  ///
  /// In en, this message translates to:
  /// **'Reset identity?'**
  String get emberWarpSettingsPageResetIdentity2;

  /// No description provided for @emberWarpSettingsPageTheRenewalDidNot.
  ///
  /// In en, this message translates to:
  /// **'The renewal did not complete — check the connection and try again.'**
  String get emberWarpSettingsPageTheRenewalDidNot;

  /// No description provided for @emberWarpSettingsPageTheSavedWarpIdentity.
  ///
  /// In en, this message translates to:
  /// **'The saved WARP identity is discarded. The next connect registers a fresh one.'**
  String get emberWarpSettingsPageTheSavedWarpIdentity;

  /// No description provided for @emberWarpSettingsPageTheUnderlayEveryV2ray.
  ///
  /// In en, this message translates to:
  /// **'The underlay every V2Ray session dials through. Applies to the next session.'**
  String get emberWarpSettingsPageTheUnderlayEveryV2ray;

  /// No description provided for @emberWarpSettingsPageTheseTwoShapeThe.
  ///
  /// In en, this message translates to:
  /// **'These two shape the exit hop when EmberWarp runs as the V2Ray underlay: the exit-node is the hop that really dials. In standalone EmberWarp mode there is no Xray in the path, so they rest.'**
  String get emberWarpSettingsPageTheseTwoShapeThe;

  /// No description provided for @emberWarpSettingsPageWithEchOnThe.
  ///
  /// In en, this message translates to:
  /// **'With ECH on, the gateway lookup always uses an encrypted resolver — never plain DNS.'**
  String get emberWarpSettingsPageWithEchOnThe;

  /// No description provided for @emberWgScanPageConnecting.
  ///
  /// In en, this message translates to:
  /// **'Connecting…'**
  String get emberWgScanPageConnecting;

  /// No description provided for @emberWgScanPageCurrentEndpoint.
  ///
  /// In en, this message translates to:
  /// **'Current endpoint: {address}:{port}'**
  String emberWgScanPageCurrentEndpoint(String address, String port);

  /// No description provided for @emberWgScanPageDisconnectBeforeScanningThe.
  ///
  /// In en, this message translates to:
  /// **'Disconnect before scanning — the probes must travel directly, not through the running tunnel.'**
  String get emberWgScanPageDisconnectBeforeScanningThe;

  /// No description provided for @emberWgScanPageEndpointScanningProbesCloudflare.
  ///
  /// In en, this message translates to:
  /// **'Endpoint scanning probes Cloudflare WARP endpoints — this config’s peer is not a WARP peer, so a scan could never find an answer for it.'**
  String get emberWgScanPageEndpointScanningProbesCloudflare;

  /// No description provided for @emberWgScanPageHandshakeMs.
  ///
  /// In en, this message translates to:
  /// **'handshake {latDigits} ms'**
  String emberWgScanPageHandshakeMs(String latDigits);

  /// No description provided for @emberWgScanPageNoEndpointAnsweredThe.
  ///
  /// In en, this message translates to:
  /// **'No endpoint answered the handshake. The network may be filtering WireGuard, or the sampled endpoints are down.'**
  String get emberWgScanPageNoEndpointAnsweredThe;

  /// No description provided for @emberWgScanPageProbedOfEndpoints.
  ///
  /// In en, this message translates to:
  /// **'Probed {latDigits} of {latDigits2} endpoints…'**
  String emberWgScanPageProbedOfEndpoints(String latDigits, String latDigits2);

  /// No description provided for @emberWgScanPageScanAgain.
  ///
  /// In en, this message translates to:
  /// **'Scan again'**
  String get emberWgScanPageScanAgain;

  /// No description provided for @emberWgScanPageScanEndpoints.
  ///
  /// In en, this message translates to:
  /// **'Scan endpoints'**
  String get emberWgScanPageScanEndpoints;

  /// No description provided for @emberWgScanPageStartScan.
  ///
  /// In en, this message translates to:
  /// **'Start scan'**
  String get emberWgScanPageStartScan;

  /// No description provided for @emberWgScanPageThatEndpointAnsweredThe.
  ///
  /// In en, this message translates to:
  /// **'That endpoint answered the scan but the tunnel did not start — check the core logs.'**
  String get emberWgScanPageThatEndpointAnsweredThe;

  /// No description provided for @emberWgScanPageTheScanCouldNot.
  ///
  /// In en, this message translates to:
  /// **'The scan could not run. Try again.'**
  String get emberWgScanPageTheScanCouldNot;

  /// No description provided for @emberWgScanPageTheScanSamplesEndpoints.
  ///
  /// In en, this message translates to:
  /// **'The scan samples endpoints from Cloudflare’s WARP ranges and probes each with a real WireGuard handshake using this config’s own keys and AmneziaWG parameters. Only endpoints that answer the handshake are listed, with the handshake time.'**
  String get emberWgScanPageTheScanSamplesEndpoints;

  /// No description provided for @emberWgScanPageThisConfigu2019sKeysOr.
  ///
  /// In en, this message translates to:
  /// **'This config’s keys or AmneziaWG values could not be used for a handshake probe. Check the config in the editor first.'**
  String get emberWgScanPageThisConfigu2019sKeysOr;

  /// No description provided for @emberWgScanPageWorkingEndpointTapOne.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} working endpoint{value} — tap one to use it and connect.'**
  String emberWgScanPageWorkingEndpointTapOne(String latDigits, String value);

  /// No description provided for @emberWireguardPagesAddManually.
  ///
  /// In en, this message translates to:
  /// **'Add manually'**
  String get emberWireguardPagesAddManually;

  /// No description provided for @emberWireguardPagesAllowedIps.
  ///
  /// In en, this message translates to:
  /// **'ALLOWED IPS'**
  String get emberWireguardPagesAllowedIps;

  /// No description provided for @emberWireguardPagesAmneziawg20.
  ///
  /// In en, this message translates to:
  /// **'AmneziaWG 2.0'**
  String get emberWireguardPagesAmneziawg20;

  /// No description provided for @emberWireguardPagesAmneziawgFailedRunningPlain.
  ///
  /// In en, this message translates to:
  /// **'AmneziaWG failed — running plain WireGuard'**
  String get emberWireguardPagesAmneziawgFailedRunningPlain;

  /// No description provided for @emberWireguardPagesAmneziawgRunsObfuscated.
  ///
  /// In en, this message translates to:
  /// **'AmneziaWG — runs obfuscated'**
  String get emberWireguardPagesAmneziawgRunsObfuscated;

  /// No description provided for @emberWireguardPagesAppsAllAppsUse.
  ///
  /// In en, this message translates to:
  /// **'Apps: all apps use this tunnel'**
  String get emberWireguardPagesAppsAllAppsUse;

  /// No description provided for @emberWireguardPagesAppsAppsBypassThis.
  ///
  /// In en, this message translates to:
  /// **'Apps: {latDigits} apps bypass this tunnel'**
  String emberWireguardPagesAppsAppsBypassThis(String latDigits);

  /// No description provided for @emberWireguardPagesAppsOnlySelectedApps.
  ///
  /// In en, this message translates to:
  /// **'Apps: only {latDigits} selected apps use this tunnel'**
  String emberWireguardPagesAppsOnlySelectedApps(String latDigits);

  /// No description provided for @emberWireguardPagesBringYourOwnConfig.
  ///
  /// In en, this message translates to:
  /// **'Bring your own config'**
  String get emberWireguardPagesBringYourOwnConfig;

  /// No description provided for @emberWireguardPagesCarriesThePeeru2019sUdp.
  ///
  /// In en, this message translates to:
  /// **'Carries the peer’s UDP inside a WebSocket tunnel (wstunnel) — for networks where the WireGuard endpoint is blocked but a ws/wss endpoint passes. A wstunnel server must run at the other end; it dials the real peer. Applies to WireGuard configs on the V2Ray engine; AmneziaWG-engine sessions are not wrapped.'**
  String get emberWireguardPagesCarriesThePeeru2019sUdp;

  /// No description provided for @emberWireguardPagesConfigFileSaved.
  ///
  /// In en, this message translates to:
  /// **'Config file saved'**
  String get emberWireguardPagesConfigFileSaved;

  /// No description provided for @emberWireguardPagesConnected.
  ///
  /// In en, this message translates to:
  /// **'Connected: {displayName}'**
  String emberWireguardPagesConnected(String displayName);

  /// No description provided for @emberWireguardPagesCopyAConfFileu2019s.
  ///
  /// In en, this message translates to:
  /// **'Copy a .conf file’s text first, then tap import'**
  String get emberWireguardPagesCopyAConfFileu2019s;

  /// No description provided for @emberWireguardPagesCopyAWireguardLink.
  ///
  /// In en, this message translates to:
  /// **'Copy a wireguard:// link first, then tap import'**
  String get emberWireguardPagesCopyAWireguardLink;

  /// No description provided for @emberWireguardPagesCouldNotReadThat.
  ///
  /// In en, this message translates to:
  /// **'Could not read that file'**
  String get emberWireguardPagesCouldNotReadThat;

  /// No description provided for @emberWireguardPagesCouldNotReadThe.
  ///
  /// In en, this message translates to:
  /// **'Could not read the clipboard'**
  String get emberWireguardPagesCouldNotReadThe;

  /// No description provided for @emberWireguardPagesDelete.
  ///
  /// In en, this message translates to:
  /// **'Delete {displayName}?'**
  String emberWireguardPagesDelete(String displayName);

  /// No description provided for @emberWireguardPagesEndpoint.
  ///
  /// In en, this message translates to:
  /// **'ENDPOINT {address}:{port}'**
  String emberWireguardPagesEndpoint(String address, String port);

  /// No description provided for @emberWireguardPagesEngineWireguard.
  ///
  /// In en, this message translates to:
  /// **'ENGINE · WIREGUARD'**
  String get emberWireguardPagesEngineWireguard;

  /// No description provided for @emberWireguardPagesEnterTheWstunnelServer.
  ///
  /// In en, this message translates to:
  /// **'Enter the wstunnel server URL.'**
  String get emberWireguardPagesEnterTheWstunnelServer;

  /// No description provided for @emberWireguardPagesExit.
  ///
  /// In en, this message translates to:
  /// **'Exit: {value}'**
  String emberWireguardPagesExit(String value);

  /// No description provided for @emberWireguardPagesExit2.
  ///
  /// In en, this message translates to:
  /// **'Exit {exitIp}{value}'**
  String emberWireguardPagesExit2(String exitIp, String value);

  /// No description provided for @emberWireguardPagesExitUnverified.
  ///
  /// In en, this message translates to:
  /// **'Exit: unverified'**
  String get emberWireguardPagesExitUnverified;

  /// No description provided for @emberWireguardPagesExitVerifiedThroughThe.
  ///
  /// In en, this message translates to:
  /// **'Exit verified through the tunnel'**
  String get emberWireguardPagesExitVerifiedThroughThe;

  /// No description provided for @emberWireguardPagesExportConf.
  ///
  /// In en, this message translates to:
  /// **'Export .conf'**
  String get emberWireguardPagesExportConf;

  /// No description provided for @emberWireguardPagesFindAFasterEndpoint.
  ///
  /// In en, this message translates to:
  /// **'Find a faster endpoint'**
  String get emberWireguardPagesFindAFasterEndpoint;

  /// No description provided for @emberWireguardPagesHandshakeSAgo.
  ///
  /// In en, this message translates to:
  /// **'Handshake {latDigits}s ago'**
  String emberWireguardPagesHandshakeSAgo(String latDigits);

  /// No description provided for @emberWireguardPagesHowItRuns.
  ///
  /// In en, this message translates to:
  /// **'How it runs'**
  String get emberWireguardPagesHowItRuns;

  /// No description provided for @emberWireguardPagesImportConfFile.
  ///
  /// In en, this message translates to:
  /// **'Import .conf file'**
  String get emberWireguardPagesImportConfFile;

  /// No description provided for @emberWireguardPagesImportFile.
  ///
  /// In en, this message translates to:
  /// **'Import file'**
  String get emberWireguardPagesImportFile;

  /// No description provided for @emberWireguardPagesImportedConfig.
  ///
  /// In en, this message translates to:
  /// **'Imported {latDigits} config{value}{value2}{value3}{value4}'**
  String emberWireguardPagesImportedConfig(
    String latDigits,
    String value,
    String value2,
    String value3,
    String value4,
  );

  /// No description provided for @emberWireguardPagesImportedConfig2.
  ///
  /// In en, this message translates to:
  /// **'Imported {latDigits} config{value}'**
  String emberWireguardPagesImportedConfig2(String latDigits, String value);

  /// No description provided for @emberWireguardPagesJ1J3NotSupported.
  ///
  /// In en, this message translates to:
  /// **'J1–J3 not supported by this engine — ignored'**
  String get emberWireguardPagesJ1J3NotSupported;

  /// No description provided for @emberWireguardPagesLastHandshake.
  ///
  /// In en, this message translates to:
  /// **'LAST HANDSHAKE'**
  String get emberWireguardPagesLastHandshake;

  /// No description provided for @emberWireguardPagesLinkCopied.
  ///
  /// In en, this message translates to:
  /// **'Link copied'**
  String get emberWireguardPagesLinkCopied;

  /// No description provided for @emberWireguardPagesNameForTheImported.
  ///
  /// In en, this message translates to:
  /// **'Name for the imported config'**
  String get emberWireguardPagesNameForTheImported;

  /// No description provided for @emberWireguardPagesNoHandshakeYetThe.
  ///
  /// In en, this message translates to:
  /// **'No handshake yet — the peer has not answered.'**
  String get emberWireguardPagesNoHandshakeYetThe;

  /// No description provided for @emberWireguardPagesNoPeerOfThis.
  ///
  /// In en, this message translates to:
  /// **'No peer of this config carried traffic — the endpoints may be filtered or down'**
  String get emberWireguardPagesNoPeerOfThis;

  /// No description provided for @emberWireguardPagesNoResponseYet.
  ///
  /// In en, this message translates to:
  /// **'No response yet'**
  String get emberWireguardPagesNoResponseYet;

  /// No description provided for @emberWireguardPagesNoWireguardConfigsYet.
  ///
  /// In en, this message translates to:
  /// **'No WireGuard configs yet — import a .conf file or a wireguard:// link in the configurations panel.'**
  String get emberWireguardPagesNoWireguardConfigsYet;

  /// No description provided for @emberWireguardPagesNothingHereYetImport.
  ///
  /// In en, this message translates to:
  /// **'Nothing here yet. Import a .conf file from storage, or paste its text; several peers in one file become a fallback group.'**
  String get emberWireguardPagesNothingHereYetImport;

  /// No description provided for @emberWireguardPagesNothingImportableInThe.
  ///
  /// In en, this message translates to:
  /// **'Nothing importable in the clipboard'**
  String get emberWireguardPagesNothingImportableInThe;

  /// No description provided for @emberWireguardPagesPasteConf.
  ///
  /// In en, this message translates to:
  /// **'Paste .conf'**
  String get emberWireguardPagesPasteConf;

  /// No description provided for @emberWireguardPagesPasteLink.
  ///
  /// In en, this message translates to:
  /// **'Paste link'**
  String get emberWireguardPagesPasteLink;

  /// No description provided for @emberWireguardPagesPeersFallbackOn.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} peers · fallback on'**
  String emberWireguardPagesPeersFallbackOn(String latDigits);

  /// No description provided for @emberWireguardPagesPing.
  ///
  /// In en, this message translates to:
  /// **'Ping —'**
  String get emberWireguardPagesPing;

  /// No description provided for @emberWireguardPagesPingFailed.
  ///
  /// In en, this message translates to:
  /// **'Ping failed'**
  String get emberWireguardPagesPingFailed;

  /// No description provided for @emberWireguardPagesPingMs.
  ///
  /// In en, this message translates to:
  /// **'Ping {latDigits}ms'**
  String emberWireguardPagesPingMs(String latDigits);

  /// No description provided for @emberWireguardPagesSAgo.
  ///
  /// In en, this message translates to:
  /// **'s ago'**
  String get emberWireguardPagesSAgo;

  /// No description provided for @emberWireguardPagesSaveUrl.
  ///
  /// In en, this message translates to:
  /// **'Save URL'**
  String get emberWireguardPagesSaveUrl;

  /// No description provided for @emberWireguardPagesScanCloudflareWarpEndpoints.
  ///
  /// In en, this message translates to:
  /// **'Scan Cloudflare WARP endpoints with this config’s own handshake.'**
  String get emberWireguardPagesScanCloudflareWarpEndpoints;

  /// No description provided for @emberWireguardPagesScanQr.
  ///
  /// In en, this message translates to:
  /// **'Scan QR'**
  String get emberWireguardPagesScanQr;

  /// No description provided for @emberWireguardPagesSelectAWireguardConfig.
  ///
  /// In en, this message translates to:
  /// **'Select a WireGuard config first, then scan for its fastest endpoint.'**
  String get emberWireguardPagesSelectAWireguardConfig;

  /// No description provided for @emberWireguardPagesSessionsForwardThroughThis.
  ///
  /// In en, this message translates to:
  /// **'Sessions forward through this server.'**
  String get emberWireguardPagesSessionsForwardThroughThis;

  /// No description provided for @emberWireguardPagesThatFileIsNot.
  ///
  /// In en, this message translates to:
  /// **'That file is not a valid WireGuard config'**
  String get emberWireguardPagesThatFileIsNot;

  /// No description provided for @emberWireguardPagesThatFileIsToo.
  ///
  /// In en, this message translates to:
  /// **'That file is too large to import (256 KB max)'**
  String get emberWireguardPagesThatFileIsToo;

  /// No description provided for @emberWireguardPagesThatTextIsNot.
  ///
  /// In en, this message translates to:
  /// **'That text is not a WireGuard config — no [Interface] section'**
  String get emberWireguardPagesThatTextIsNot;

  /// No description provided for @emberWireguardPagesTheUrlMustStart.
  ///
  /// In en, this message translates to:
  /// **'The URL must start with ws:// or wss:// — nothing was saved.'**
  String get emberWireguardPagesTheUrlMustStart;

  /// No description provided for @emberWireguardPagesTheUrlMustStart2.
  ///
  /// In en, this message translates to:
  /// **'The URL must start with ws:// or wss://.'**
  String get emberWireguardPagesTheUrlMustStart2;

  /// No description provided for @emberWireguardPagesThisRemovesTheConfig.
  ///
  /// In en, this message translates to:
  /// **'This removes the config and its stored traffic totals. If it is connected, it is disconnected first.'**
  String get emberWireguardPagesThisRemovesTheConfig;

  /// No description provided for @emberWireguardPagesTrafficIsFlowing.
  ///
  /// In en, this message translates to:
  /// **'Traffic is flowing'**
  String get emberWireguardPagesTrafficIsFlowing;

  /// No description provided for @emberWireguardPagesTunnelIsUpBut.
  ///
  /// In en, this message translates to:
  /// **'Tunnel is up, but the peer has not answered yet — no traffic has flowed and the exit is unverified.'**
  String get emberWireguardPagesTunnelIsUpBut;

  /// No description provided for @emberWireguardPagesTunnelUp.
  ///
  /// In en, this message translates to:
  /// **'Tunnel up: {displayName}'**
  String emberWireguardPagesTunnelUp(String displayName);

  /// No description provided for @emberWireguardPagesWireguard.
  ///
  /// In en, this message translates to:
  /// **'WireGuard'**
  String get emberWireguardPagesWireguard;

  /// No description provided for @emberWireguardPagesWireguardConfigInThe.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} WireGuard config{value} in the store'**
  String emberWireguardPagesWireguardConfigInThe(
    String latDigits,
    String value,
  );

  /// No description provided for @emberWireguardPagesWireguardConfigPickOne.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} WireGuard config{value} — pick one in the configurations panel.'**
  String emberWireguardPagesWireguardConfigPickOne(
    String latDigits,
    String value,
  );

  /// No description provided for @emberWireguardPagesWireguardConfigurations.
  ///
  /// In en, this message translates to:
  /// **'WireGuard configurations'**
  String get emberWireguardPagesWireguardConfigurations;

  /// No description provided for @emberWireguardPagesWireguardOverWebsocket.
  ///
  /// In en, this message translates to:
  /// **'WireGuard over WebSocket'**
  String get emberWireguardPagesWireguardOverWebsocket;

  /// No description provided for @emberWireguardPagesWireguardRidesTheV2ray.
  ///
  /// In en, this message translates to:
  /// **'WireGuard rides the V2Ray engine’s core as an outbound — the same tunnel, stats and routing as every other config. A config with several peers tries them in order until one carries traffic (peer fallback). A config with AmneziaWG parameters runs on Ember’s AmneziaWG engine instead, with the obfuscation applied for real; a peer the obfuscated tunnel cannot reach falls back to plain WireGuard.'**
  String get emberWireguardPagesWireguardRidesTheV2ray;

  /// No description provided for @emberWireguardPagesWstunnelServerUrl.
  ///
  /// In en, this message translates to:
  /// **'wstunnel server URL'**
  String get emberWireguardPagesWstunnelServerUrl;

  /// No description provided for @emberWireguardPagesYourOwnConfigsNo.
  ///
  /// In en, this message translates to:
  /// **'Your own configs, no account'**
  String get emberWireguardPagesYourOwnConfigsNo;

  /// No description provided for @emberMozillaBootstrapOff.
  ///
  /// In en, this message translates to:
  /// **'Off'**
  String get emberMozillaBootstrapOff;

  /// No description provided for @emberMozillaBootstrapDirect.
  ///
  /// In en, this message translates to:
  /// **'Direct'**
  String get emberMozillaBootstrapDirect;

  /// No description provided for @emberPsiphonPagesAutoFrontedAndPlain.
  ///
  /// In en, this message translates to:
  /// **'Auto — fronted and plain rungs alternate'**
  String get emberPsiphonPagesAutoFrontedAndPlain;

  /// No description provided for @emberPsiphonPagesBridgesOnlyNoPlain.
  ///
  /// In en, this message translates to:
  /// **'Bridges only — no plain direct rung'**
  String get emberPsiphonPagesBridgesOnlyNoPlain;

  /// No description provided for @emberPsiphonPagesNoBridgesDirectAnd.
  ///
  /// In en, this message translates to:
  /// **'No bridges — direct and relayed only'**
  String get emberPsiphonPagesNoBridgesDirectAnd;

  /// No description provided for @emberWireguardPagesImportNoteAwg.
  ///
  /// In en, this message translates to:
  /// **' — AmneziaWG parameters found: runs with AmneziaWG obfuscation (falls back to plain WireGuard if the obfuscated tunnel cannot reach the server)'**
  String get emberWireguardPagesImportNoteAwg;

  /// No description provided for @emberWireguardPagesImportNoteJ.
  ///
  /// In en, this message translates to:
  /// **' — note: J1–J3 parameters are not supported by this engine and are ignored'**
  String get emberWireguardPagesImportNoteJ;

  /// No description provided for @emberWireguardPagesImportNoteFamily.
  ///
  /// In en, this message translates to:
  /// **' — note: {familyNote}'**
  String emberWireguardPagesImportNoteFamily(String familyNote);

  /// No description provided for @emberLanternServersLine.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} SERVERS · {mode}'**
  String emberLanternServersLine(String latDigits, String mode);

  /// No description provided for @emberLanternModePrivate.
  ///
  /// In en, this message translates to:
  /// **'PRIVATE'**
  String get emberLanternModePrivate;

  /// No description provided for @emberLanternModeAutomatic.
  ///
  /// In en, this message translates to:
  /// **'AUTOMATIC'**
  String get emberLanternModeAutomatic;

  /// No description provided for @emberLanternModePinned.
  ///
  /// In en, this message translates to:
  /// **'PINNED'**
  String get emberLanternModePinned;

  /// No description provided for @emberOpenvpnPagesNoCleanStop.
  ///
  /// In en, this message translates to:
  /// **' (no clean stop)'**
  String get emberOpenvpnPagesNoCleanStop;

  /// No description provided for @emberPsiphonPagesAStation.
  ///
  /// In en, this message translates to:
  /// **'a station'**
  String get emberPsiphonPagesAStation;

  /// No description provided for @emberAccountsAddAnyway.
  ///
  /// In en, this message translates to:
  /// **'Add anyway'**
  String get emberAccountsAddAnyway;

  /// No description provided for @emberAccountsUnencryptedSubscription.
  ///
  /// In en, this message translates to:
  /// **'Unencrypted subscription'**
  String get emberAccountsUnencryptedSubscription;

  /// No description provided for @emberBatteryReportLoading.
  ///
  /// In en, this message translates to:
  /// **'Loading…'**
  String get emberBatteryReportLoading;

  /// No description provided for @emberEmergencyConnectionReset.
  ///
  /// In en, this message translates to:
  /// **'connection reset'**
  String get emberEmergencyConnectionReset;

  /// No description provided for @emberEmergencyNoRoute.
  ///
  /// In en, this message translates to:
  /// **'no route'**
  String get emberEmergencyNoRoute;

  /// No description provided for @emberEmergencyTimedOut.
  ///
  /// In en, this message translates to:
  /// **'timed out'**
  String get emberEmergencyTimedOut;

  /// No description provided for @emberEmergencyTryWarp.
  ///
  /// In en, this message translates to:
  /// **'Try WARP'**
  String get emberEmergencyTryWarp;

  /// No description provided for @emberFastestPruneSheetAndMore.
  ///
  /// In en, this message translates to:
  /// **'{keptNames} · and {latDigits} more'**
  String emberFastestPruneSheetAndMore(String keptNames, String latDigits);

  /// No description provided for @emberFastestPruneSheetConfigs.
  ///
  /// In en, this message translates to:
  /// **'{scopeName} · {latDigits} configs'**
  String emberFastestPruneSheetConfigs(String scopeName, String latDigits);

  /// No description provided for @emberFastestPruneSheetConfigs2.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} configs'**
  String emberFastestPruneSheetConfigs2(String latDigits);

  /// No description provided for @emberFastestPruneSheetIsTheActiveConfig.
  ///
  /// In en, this message translates to:
  /// **'\"{value}\" is the active config — it stays even though it is outside the fastest {latDigits}.'**
  String emberFastestPruneSheetIsTheActiveConfig(
    String value,
    String latDigits,
  );

  /// No description provided for @emberFastestPruneSheetKeepOnlyTheFastest.
  ///
  /// In en, this message translates to:
  /// **'Keep only the fastest'**
  String get emberFastestPruneSheetKeepOnlyTheFastest;

  /// No description provided for @emberFastestPruneSheetNoTestResultsYet.
  ///
  /// In en, this message translates to:
  /// **'No test results yet in this scope — run Test All to measure every config first. Pruning without results would delete configs blind.'**
  String get emberFastestPruneSheetNoTestResultsYet;

  /// No description provided for @emberFastestPruneSheetOfThemNeverTested.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} of them never tested'**
  String emberFastestPruneSheetOfThemNeverTested(String latDigits);

  /// No description provided for @emberFastestPruneSheetOnlyConfigsInThis.
  ///
  /// In en, this message translates to:
  /// **'Only {latDigits} configs in this scope — already within the fastest {latDigits2}.'**
  String emberFastestPruneSheetOnlyConfigsInThis(
    String latDigits,
    String latDigits2,
  );

  /// No description provided for @emberFastestPruneSheetOnlyOfConfigsHave.
  ///
  /// In en, this message translates to:
  /// **'Only {latDigits} of {latDigits2} configs have test results — the fastest {latDigits3} cannot be picked from that alone. Run Test All to measure the rest first.'**
  String emberFastestPruneSheetOnlyOfConfigsHave(
    String latDigits,
    String latDigits2,
    String latDigits3,
  );

  /// No description provided for @emberFastestPruneSheetOnlyTestedConfigsCan.
  ///
  /// In en, this message translates to:
  /// **'Only {latDigits} tested configs can be kept — the rest exit in excluded countries, so there is nothing to prune.'**
  String emberFastestPruneSheetOnlyTestedConfigsCan(String latDigits);

  /// No description provided for @emberFastestPruneSheetRemove.
  ///
  /// In en, this message translates to:
  /// **'Remove {latDigits}'**
  String emberFastestPruneSheetRemove(String latDigits);

  /// No description provided for @emberFastestPruneSheetRunTestAll.
  ///
  /// In en, this message translates to:
  /// **'Run Test All'**
  String get emberFastestPruneSheetRunTestAll;

  /// No description provided for @emberFastestPruneSheetThisDeletesTheRemoved.
  ///
  /// In en, this message translates to:
  /// **'This deletes the removed profiles from this device and cannot be undone.{value}'**
  String emberFastestPruneSheetThisDeletesTheRemoved(String value);

  /// No description provided for @emberLeakTestPageCannotBeMeasuredFrom.
  ///
  /// In en, this message translates to:
  /// **'Cannot be measured from the app: only the resolver knows where it answers from. What the app controls is WHICH resolver is used (above).'**
  String get emberLeakTestPageCannotBeMeasuredFrom;

  /// No description provided for @emberLeakTestPageCheckWhetherThisResolver.
  ///
  /// In en, this message translates to:
  /// **'{dnsEndpoint} — check whether this resolver is reached through the tunnel.'**
  String emberLeakTestPageCheckWhetherThisResolver(String dnsEndpoint);

  /// No description provided for @emberLeakTestPageCouldNotBeRead.
  ///
  /// In en, this message translates to:
  /// **'Could not be read for this engine yet — give the session a few seconds.'**
  String get emberLeakTestPageCouldNotBeRead;

  /// No description provided for @emberLeakTestPageDnsCountryVsExit.
  ///
  /// In en, this message translates to:
  /// **'DNS country vs exit country'**
  String get emberLeakTestPageDnsCountryVsExit;

  /// No description provided for @emberLeakTestPageEncryptCopy.
  ///
  /// In en, this message translates to:
  /// **'ENCRYPT & COPY'**
  String get emberLeakTestPageEncryptCopy;

  /// No description provided for @emberLeakTestPageEncryptDiagnostics.
  ///
  /// In en, this message translates to:
  /// **'Encrypt diagnostics'**
  String get emberLeakTestPageEncryptDiagnostics;

  /// No description provided for @emberLeakTestPageEncryptedDiagnosticsCopiedThe.
  ///
  /// In en, this message translates to:
  /// **'Encrypted diagnostics copied — the password is the only way back in; Ember does not keep it.'**
  String get emberLeakTestPageEncryptedDiagnosticsCopiedThe;

  /// No description provided for @emberLeakTestPageExitCountry.
  ///
  /// In en, this message translates to:
  /// **'Exit country'**
  String get emberLeakTestPageExitCountry;

  /// No description provided for @emberLeakTestPageExitIp.
  ///
  /// In en, this message translates to:
  /// **'Exit IP'**
  String get emberLeakTestPageExitIp;

  /// No description provided for @emberLeakTestPageExportEncrypted.
  ///
  /// In en, this message translates to:
  /// **'EXPORT ENCRYPTED'**
  String get emberLeakTestPageExportEncrypted;

  /// No description provided for @emberLeakTestPageExportLog.
  ///
  /// In en, this message translates to:
  /// **'EXPORT LOG'**
  String get emberLeakTestPageExportLog;

  /// No description provided for @emberLeakTestPageLiveJournal.
  ///
  /// In en, this message translates to:
  /// **'LIVE JOURNAL'**
  String get emberLeakTestPageLiveJournal;

  /// No description provided for @emberLeakTestPageNotReadYet.
  ///
  /// In en, this message translates to:
  /// **'Not read yet.'**
  String get emberLeakTestPageNotReadYet;

  /// No description provided for @emberLeakTestPageNothingIsConnectedConnect.
  ///
  /// In en, this message translates to:
  /// **'Nothing is connected — connect first, then run the test.'**
  String get emberLeakTestPageNothingIsConnectedConnect;

  /// No description provided for @emberLeakTestPageRepeatThePassword.
  ///
  /// In en, this message translates to:
  /// **'Repeat the password'**
  String get emberLeakTestPageRepeatThePassword;

  /// No description provided for @emberLeakTestPageRunAgain.
  ///
  /// In en, this message translates to:
  /// **'Run again'**
  String get emberLeakTestPageRunAgain;

  /// No description provided for @emberLeakTestPageRunAllChecks.
  ///
  /// In en, this message translates to:
  /// **'RUN ALL CHECKS'**
  String get emberLeakTestPageRunAllChecks;

  /// No description provided for @emberLeakTestPageTheAddressTheInternet.
  ///
  /// In en, this message translates to:
  /// **'{exitIp} — the address the internet sees. Ember has no pre-VPN reading of your real address to compare it with, so this row cannot prove the tunnel is carrying you.'**
  String emberLeakTestPageTheAddressTheInternet(String exitIp);

  /// No description provided for @emberLeakTestPageTheInAppWebrtc.
  ///
  /// In en, this message translates to:
  /// **'The in-app WebRTC probe gathered no ICE host candidates — WebRTC exposes no local address from inside the app right now.'**
  String get emberLeakTestPageTheInAppWebrtc;

  /// No description provided for @emberLeakTestPageTheInAppWebrtc2.
  ///
  /// In en, this message translates to:
  /// **'The in-app WebRTC probe saw {length} ICE host candidate(s): {value}. The tunnel interface\'s own address is expected here; an address from your home or office LAN in this list is what a WebRTC leak looks like to a page that asks.'**
  String emberLeakTestPageTheInAppWebrtc2(String length, String value);

  /// No description provided for @emberLeakTestPageThePasswordsDoNot.
  ///
  /// In en, this message translates to:
  /// **'The passwords do not match.'**
  String get emberLeakTestPageThePasswordsDoNot;

  /// No description provided for @emberLeakTestPageThisEngineManagesIts.
  ///
  /// In en, this message translates to:
  /// **'This engine manages its own DNS; the app cannot see which resolver answers.'**
  String get emberLeakTestPageThisEngineManagesIts;

  /// No description provided for @emberLeakTestPageThisSessionIsConfigured.
  ///
  /// In en, this message translates to:
  /// **'{dnsEndpoint} — this session is configured to reach its resolver through the tunnel, encrypted. That is the configuration; the app cannot watch the queries themselves.'**
  String emberLeakTestPageThisSessionIsConfigured(String dnsEndpoint);

  /// No description provided for @emberLeakTestPageUseAtLeast8.
  ///
  /// In en, this message translates to:
  /// **'Use at least 8 characters.'**
  String get emberLeakTestPageUseAtLeast8;

  /// No description provided for @emberLeakTestPageWebrtcInAppProbe.
  ///
  /// In en, this message translates to:
  /// **'WebRTC (in-app probe)'**
  String get emberLeakTestPageWebrtcInAppProbe;

  /// No description provided for @emberLeakTestPageWebrtcLivesInBrowsers.
  ///
  /// In en, this message translates to:
  /// **'WebRTC lives in browsers and calling apps, not in the tunnel — the app cannot measure it. While connected, a browser leak-test page shows what WebRTC reveals; with the VPN up it should show the exit IP, not your real one.'**
  String get emberLeakTestPageWebrtcLivesInBrowsers;

  /// No description provided for @emberLeakTestPageWhatTheOutsideWorld.
  ///
  /// In en, this message translates to:
  /// **'What the outside world sees while you are connected — and what no app can measure from the phone itself.'**
  String get emberLeakTestPageWhatTheOutsideWorld;

  /// No description provided for @emberLicensesPageCcBySa4.
  ///
  /// In en, this message translates to:
  /// **'CC BY-SA 4.0'**
  String get emberLicensesPageCcBySa4;

  /// No description provided for @emberLicensesPageDnsttClient.
  ///
  /// In en, this message translates to:
  /// **'dnstt client'**
  String get emberLicensesPageDnsttClient;

  /// No description provided for @emberLicensesPageEmberwarpCore.
  ///
  /// In en, this message translates to:
  /// **'EmberWarp core'**
  String get emberLicensesPageEmberwarpCore;

  /// No description provided for @emberLicensesPageGeoipDataNotice.
  ///
  /// In en, this message translates to:
  /// **'GeoIP data notice'**
  String get emberLicensesPageGeoipDataNotice;

  /// No description provided for @emberLicensesPageGnuAfferoGeneralPublic.
  ///
  /// In en, this message translates to:
  /// **'GNU Affero General Public License 3.0'**
  String get emberLicensesPageGnuAfferoGeneralPublic;

  /// No description provided for @emberLicensesPageGnuAgpl30.
  ///
  /// In en, this message translates to:
  /// **'GNU AGPL-3.0'**
  String get emberLicensesPageGnuAgpl30;

  /// No description provided for @emberLicensesPageGnuGpl30.
  ///
  /// In en, this message translates to:
  /// **'GNU GPL-3.0'**
  String get emberLicensesPageGnuGpl30;

  /// No description provided for @emberLicensesPageGnuGpl302.
  ///
  /// In en, this message translates to:
  /// **'GNU GPL-3.0-or-later'**
  String get emberLicensesPageGnuGpl302;

  /// No description provided for @emberLicensesPageMitLicense.
  ///
  /// In en, this message translates to:
  /// **'MIT License'**
  String get emberLicensesPageMitLicense;

  /// No description provided for @emberLicensesPageMozillaPublicLicense2.
  ///
  /// In en, this message translates to:
  /// **'Mozilla Public License 2.0'**
  String get emberLicensesPageMozillaPublicLicense2;

  /// No description provided for @emberLicensesPageOfflineCountryDataV2fly.
  ///
  /// In en, this message translates to:
  /// **'Offline country data (v2fly/geoip)'**
  String get emberLicensesPageOfflineCountryDataV2fly;

  /// No description provided for @emberLicensesPageOpenvpn3Core.
  ///
  /// In en, this message translates to:
  /// **'OpenVPN3 core'**
  String get emberLicensesPageOpenvpn3Core;

  /// No description provided for @emberLicensesPagePsiphonCore.
  ///
  /// In en, this message translates to:
  /// **'Psiphon core'**
  String get emberLicensesPagePsiphonCore;

  /// No description provided for @emberLicensesPagePublicDomainCc0.
  ///
  /// In en, this message translates to:
  /// **'Public domain (CC0)'**
  String get emberLicensesPagePublicDomainCc0;

  /// No description provided for @emberLicensesPageReadTheAgpl3.
  ///
  /// In en, this message translates to:
  /// **'Read the AGPL-3.0 text'**
  String get emberLicensesPageReadTheAgpl3;

  /// No description provided for @emberLicensesPageReadTheCcBy.
  ///
  /// In en, this message translates to:
  /// **'Read the CC BY-SA 4.0 text'**
  String get emberLicensesPageReadTheCcBy;

  /// No description provided for @emberLicensesPageReadTheDataNotice.
  ///
  /// In en, this message translates to:
  /// **'Read the data notice'**
  String get emberLicensesPageReadTheDataNotice;

  /// No description provided for @emberLicensesPageReadTheGpl3.
  ///
  /// In en, this message translates to:
  /// **'Read the GPL-3.0 text'**
  String get emberLicensesPageReadTheGpl3;

  /// No description provided for @emberLicensesPageReadTheMitText.
  ///
  /// In en, this message translates to:
  /// **'Read the MIT text'**
  String get emberLicensesPageReadTheMitText;

  /// No description provided for @emberLicensesPageShirokhorshidBootstrap.
  ///
  /// In en, this message translates to:
  /// **'Shirokhorshid bootstrap'**
  String get emberLicensesPageShirokhorshidBootstrap;

  /// No description provided for @emberLicensesPageSourceErebeWstunnel.
  ///
  /// In en, this message translates to:
  /// **'Source: erebe/wstunnel'**
  String get emberLicensesPageSourceErebeWstunnel;

  /// No description provided for @emberLicensesPageSourceMatinsenpaiSenpaiscanner.
  ///
  /// In en, this message translates to:
  /// **'Source: matinsenpai/senpaiscanner'**
  String get emberLicensesPageSourceMatinsenpaiSenpaiscanner;

  /// No description provided for @emberLicensesPageSourceMygodDnstt.
  ///
  /// In en, this message translates to:
  /// **'Source: Mygod/dnstt'**
  String get emberLicensesPageSourceMygodDnstt;

  /// No description provided for @emberLicensesPageSourceOpenvpnOpenvpn3.
  ///
  /// In en, this message translates to:
  /// **'Source: OpenVPN/openvpn3'**
  String get emberLicensesPageSourceOpenvpnOpenvpn3;

  /// No description provided for @emberLicensesPageSourcePatternihaAether.
  ///
  /// In en, this message translates to:
  /// **'Source: patterniha/Aether'**
  String get emberLicensesPageSourcePatternihaAether;

  /// No description provided for @emberLicensesPageSourcePsiphonLabsPsiphon.
  ///
  /// In en, this message translates to:
  /// **'Source: Psiphon-Labs/psiphon-tunnel-core'**
  String get emberLicensesPageSourcePsiphonLabsPsiphon;

  /// No description provided for @emberLicensesPageSourceShirokhorshidShirokhorshidAndroid.
  ///
  /// In en, this message translates to:
  /// **'Source: shirokhorshid/shirokhorshid-android'**
  String get emberLicensesPageSourceShirokhorshidShirokhorshidAndroid;

  /// No description provided for @emberLicensesPageSourceV2flyGeoip.
  ///
  /// In en, this message translates to:
  /// **'Source: v2fly/geoip'**
  String get emberLicensesPageSourceV2flyGeoip;

  /// No description provided for @emberLicensesPageSourceWgtunnelAndroid.
  ///
  /// In en, this message translates to:
  /// **'Source: wgtunnel/android'**
  String get emberLicensesPageSourceWgtunnelAndroid;

  /// No description provided for @emberLicensesPageSourceWgtunnelCore.
  ///
  /// In en, this message translates to:
  /// **'Source: wgtunnel/core'**
  String get emberLicensesPageSourceWgtunnelCore;

  /// No description provided for @emberLicensesPageSourceXtlsXrayCore.
  ///
  /// In en, this message translates to:
  /// **'Source: XTLS/Xray-core'**
  String get emberLicensesPageSourceXtlsXrayCore;

  /// No description provided for @emberLicensesPageTheAmneziawgEngineThe.
  ///
  /// In en, this message translates to:
  /// **'The AmneziaWG engine: the tunnel backend, its Android JNI bridge and its config parser, from the WG Tunnel project by Zane Schepke and contributors. Its tunnel library is built on amneziawg-go by the Amnezia VPN team (MIT License), its config parser embeds a Curve25519 implementation (Apache License 2.0), and the backend links hev-socks5-tunnel, Copyright (c) hev and contributors (MIT License), per the core’s NOTICE file.'**
  String get emberLicensesPageTheAmneziawgEngineThe;

  /// No description provided for @emberLicensesPageTheDnsttUnderlayu2019sTunnel.
  ///
  /// In en, this message translates to:
  /// **'The DNSTT underlay’s tunnel client, by David Fifield and contributors — DNS tunnel transport for the V2Ray chain.'**
  String get emberLicensesPageTheDnsttUnderlayu2019sTunnel;

  /// No description provided for @emberLicensesPageTheLicenseTextCould.
  ///
  /// In en, this message translates to:
  /// **'The license text could not be loaded.'**
  String get emberLicensesPageTheLicenseTextCould;

  /// No description provided for @emberLicensesPageTheNoticeTextCould.
  ///
  /// In en, this message translates to:
  /// **'The notice text could not be loaded.'**
  String get emberLicensesPageTheNoticeTextCould;

  /// No description provided for @emberLicensesPageTheOfflineCountryTables.
  ///
  /// In en, this message translates to:
  /// **'The offline country tables the app consults when an exit lookup cannot name a country: adapted from the v2fly/geoip release 202610050438 — country ranges converted to sorted, merged IP ranges, with private, test and unspecified groups omitted. The v2fly project also credits free IP geolocation data by DB-IP (CC BY 4.0).'**
  String get emberLicensesPageTheOfflineCountryTables;

  /// No description provided for @emberLicensesPageTheOpenvpnEngineS.
  ///
  /// In en, this message translates to:
  /// **'The OpenVPN engine’s protocol core.'**
  String get emberLicensesPageTheOpenvpnEngineS;

  /// No description provided for @emberLicensesPageTheOptionalShiroBootstrap.
  ///
  /// In en, this message translates to:
  /// **'The optional Shiro bootstrap in Psiphon settings: the public partner bootstrap from the Shirokhorshid project (Shirokhorshid/MehrON) — identity set, embedded server list and fronting overrides, used only when the toggle is on.'**
  String get emberLicensesPageTheOptionalShiroBootstrap;

  /// No description provided for @emberLicensesPageThePsiphonEngineu2019sTunnel.
  ///
  /// In en, this message translates to:
  /// **'The Psiphon engine’s tunnel core (psiphon-tunnel-core, by Psiphon Inc. and contributors), run through its Android host library.'**
  String get emberLicensesPageThePsiphonEngineu2019sTunnel;

  /// No description provided for @emberLicensesPageTheSenpaiEndpointScanner.
  ///
  /// In en, this message translates to:
  /// **'The Senpai endpoint scanner in the DPI Lab, by matinsenpai and contributors — the binary ships unmodified from the LML release, under the MIT License.'**
  String get emberLicensesPageTheSenpaiEndpointScanner;

  /// No description provided for @emberLicensesPageTheV2rayEngineWith.
  ///
  /// In en, this message translates to:
  /// **'The V2Ray engine, with the dialMode / Finalmask / +one patches from the patterniha fork of XTLS/Xray-core.'**
  String get emberLicensesPageTheV2rayEngineWith;

  /// No description provided for @emberLicensesPageTheWarpEngineIs.
  ///
  /// In en, this message translates to:
  /// **'The WARP engine is built from the Aether client by patterniha (source at commit d58f9d5), renamed as its trademark policy requires. Under the AGPL, the complete corresponding source is available at the link below, and the full license text ships with the app.'**
  String get emberLicensesPageTheWarpEngineIs;

  /// No description provided for @emberLicensesPageTheWireguardOverWebsocket.
  ///
  /// In en, this message translates to:
  /// **'The WireGuard-over-WebSocket forwarder, by erebe and contributors.'**
  String get emberLicensesPageTheWireguardOverWebsocket;

  /// No description provided for @emberLicensesPageWgTunnelBackend.
  ///
  /// In en, this message translates to:
  /// **'WG Tunnel backend'**
  String get emberLicensesPageWgTunnelBackend;

  /// No description provided for @emberLicensesPageWstunnelClient.
  ///
  /// In en, this message translates to:
  /// **'wstunnel client'**
  String get emberLicensesPageWstunnelClient;

  /// No description provided for @emberLicensesPageXrayCorePatched.
  ///
  /// In en, this message translates to:
  /// **'Xray core (patched)'**
  String get emberLicensesPageXrayCorePatched;

  /// No description provided for @emberPairingAllCodesReceivedEnter.
  ///
  /// In en, this message translates to:
  /// **'All codes received — enter the password.'**
  String get emberPairingAllCodesReceivedEnter;

  /// No description provided for @emberPairingClearedPointTheCamera.
  ///
  /// In en, this message translates to:
  /// **'Cleared — point the camera at the transfer codes.'**
  String get emberPairingClearedPointTheCamera;

  /// No description provided for @emberPairingCodeOfScanThem.
  ///
  /// In en, this message translates to:
  /// **'Code {value} of {length} — scan them in any order on the other device.'**
  String emberPairingCodeOfScanThem(String value, String length);

  /// No description provided for @emberPairingCreateTransferCodes.
  ///
  /// In en, this message translates to:
  /// **'Create transfer codes'**
  String get emberPairingCreateTransferCodes;

  /// No description provided for @emberPairingFromGallery.
  ///
  /// In en, this message translates to:
  /// **'From gallery'**
  String get emberPairingFromGallery;

  /// No description provided for @emberPairingGotOfCodes.
  ///
  /// In en, this message translates to:
  /// **'Got {received} of {total} codes…'**
  String emberPairingGotOfCodes(String received, String total);

  /// No description provided for @emberPairingNoTransferCodeFound.
  ///
  /// In en, this message translates to:
  /// **'No transfer code found in that image.'**
  String get emberPairingNoTransferCodeFound;

  /// No description provided for @emberPairingPointTheCameraAt.
  ///
  /// In en, this message translates to:
  /// **'Point the camera at the transfer codes.'**
  String get emberPairingPointTheCameraAt;

  /// No description provided for @emberPairingSendToAnotherDevice.
  ///
  /// In en, this message translates to:
  /// **'Send to another device'**
  String get emberPairingSendToAnotherDevice;

  /// No description provided for @emberPairingStartOver.
  ///
  /// In en, this message translates to:
  /// **'Start over'**
  String get emberPairingStartOver;

  /// No description provided for @emberPairingThatCodeBelongsTo.
  ///
  /// In en, this message translates to:
  /// **'That code belongs to a different transfer ({received} of {total} collected here). Start over to receive that one instead.'**
  String emberPairingThatCodeBelongsTo(String received, String total);

  /// No description provided for @emberPairingThatPayloadIsNot.
  ///
  /// In en, this message translates to:
  /// **'That payload is not an Ember backup.'**
  String get emberPairingThatPayloadIsNot;

  /// No description provided for @emberPairingTheSavedDataCould.
  ///
  /// In en, this message translates to:
  /// **'The saved data could not be read, so there is nothing to send.'**
  String get emberPairingTheSavedDataCould;

  /// No description provided for @emberPairingTransferPassword.
  ///
  /// In en, this message translates to:
  /// **'Transfer password'**
  String get emberPairingTransferPassword;

  /// No description provided for @emberPairingTransferredConfigsSubscriptions.
  ///
  /// In en, this message translates to:
  /// **'Transferred: {profiles} configs, {subscriptions} subscriptions{value}{value2}{value3}'**
  String emberPairingTransferredConfigsSubscriptions(
    String profiles,
    String subscriptions,
    String value,
    String value2,
    String value3,
  );

  /// No description provided for @emberPairingUseAPasswordOf.
  ///
  /// In en, this message translates to:
  /// **'Use a password of at least 4 characters.'**
  String get emberPairingUseAPasswordOf;

  /// No description provided for @emberPairingWrongPasswordOrThe.
  ///
  /// In en, this message translates to:
  /// **'Wrong password, or the codes are damaged.'**
  String get emberPairingWrongPasswordOrThe;

  /// No description provided for @emberPairingYourConfigsAndSubscriptions.
  ///
  /// In en, this message translates to:
  /// **'Your configs and subscriptions are sealed with a password only you know — the QR codes alone reveal nothing. On the other device: Settings → Restore → Receive from another device.'**
  String get emberPairingYourConfigsAndSubscriptions;

  /// No description provided for @emberQrPagesCouldNotImportThat.
  ///
  /// In en, this message translates to:
  /// **'Could not import that text.'**
  String get emberQrPagesCouldNotImportThat;

  /// No description provided for @emberQrPagesCouldNotReadThat.
  ///
  /// In en, this message translates to:
  /// **'Could not read that file.'**
  String get emberQrPagesCouldNotReadThat;

  /// No description provided for @emberQrPagesEmberImportFailed.
  ///
  /// In en, this message translates to:
  /// **'Ember import failed: {first}'**
  String emberQrPagesEmberImportFailed(String first);

  /// No description provided for @emberQrPagesImportFromAFile.
  ///
  /// In en, this message translates to:
  /// **'Import from a file'**
  String get emberQrPagesImportFromAFile;

  /// No description provided for @emberQrPagesNoQrCodeFound.
  ///
  /// In en, this message translates to:
  /// **'No QR code found in that image'**
  String get emberQrPagesNoQrCodeFound;

  /// No description provided for @emberQrPagesNoteThisLinkWas.
  ///
  /// In en, this message translates to:
  /// **'Note: this link was past its expiry — imported anyway (expiry is advisory).'**
  String get emberQrPagesNoteThisLinkWas;

  /// No description provided for @emberQrPagesPointTheCameraAt.
  ///
  /// In en, this message translates to:
  /// **'Point the camera at a QR code — a config link or a subscription URL.'**
  String get emberQrPagesPointTheCameraAt;

  /// No description provided for @emberQrPagesScanWithEmberOn.
  ///
  /// In en, this message translates to:
  /// **'Scan with Ember on another device to add this subscription there.'**
  String get emberQrPagesScanWithEmberOn;

  /// No description provided for @emberQrPagesSubscriptionAddedConfig.
  ///
  /// In en, this message translates to:
  /// **'Subscription \"{name}\" added ({configs} config{value})'**
  String emberQrPagesSubscriptionAddedConfig(
    String name,
    String configs,
    String value,
  );

  /// No description provided for @emberQrPagesThatPasswordDidNot.
  ///
  /// In en, this message translates to:
  /// **'That password did not open the protected link.'**
  String get emberQrPagesThatPasswordDidNot;

  /// No description provided for @emberQrPagesThisShareLinkIs.
  ///
  /// In en, this message translates to:
  /// **'This share link is protected with a password.'**
  String get emberQrPagesThisShareLinkIs;

  /// No description provided for @emberQrPagesThisSubscriptionAddressUses.
  ///
  /// In en, this message translates to:
  /// **'This subscription address uses plain http, not https. The address itself is a private key, and anyone on the network path could read it and the configs it returns, or replace them. Add it only if you trust this network.'**
  String get emberQrPagesThisSubscriptionAddressUses;

  /// No description provided for @emberQrPagesTorchOff.
  ///
  /// In en, this message translates to:
  /// **'Torch off'**
  String get emberQrPagesTorchOff;

  /// No description provided for @emberQrPagesTorchOn.
  ///
  /// In en, this message translates to:
  /// **'Torch on'**
  String get emberQrPagesTorchOn;

  /// No description provided for @emberQrPagesUnlock.
  ///
  /// In en, this message translates to:
  /// **'Unlock'**
  String get emberQrPagesUnlock;

  /// No description provided for @emberRecycleBinPageDeletePermanently.
  ///
  /// In en, this message translates to:
  /// **'Delete permanently?'**
  String get emberRecycleBinPageDeletePermanently;

  /// No description provided for @emberRecycleBinPageDeletePermanently2.
  ///
  /// In en, this message translates to:
  /// **'Delete permanently'**
  String get emberRecycleBinPageDeletePermanently2;

  /// No description provided for @emberRecycleBinPageDeletedConfig.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} deleted config{value}'**
  String emberRecycleBinPageDeletedConfig(String latDigits, String value);

  /// No description provided for @emberRecycleBinPageNothingHereConfigsYou.
  ///
  /// In en, this message translates to:
  /// **'Nothing here. Configs you delete from a subscription wait here until you restore or permanently delete them.'**
  String get emberRecycleBinPageNothingHereConfigsYou;

  /// No description provided for @emberRecycleBinPageRecentlyDeleted.
  ///
  /// In en, this message translates to:
  /// **'Recently deleted'**
  String get emberRecycleBinPageRecentlyDeleted;

  /// No description provided for @emberRecycleBinPageRestore.
  ///
  /// In en, this message translates to:
  /// **'Restore'**
  String get emberRecycleBinPageRestore;

  /// No description provided for @emberRecycleBinPageRestoringAConfigBrings.
  ///
  /// In en, this message translates to:
  /// **'Restoring a config brings it straight back. Entries deleted before this build return the next time their subscription refreshes.'**
  String get emberRecycleBinPageRestoringAConfigBrings;

  /// No description provided for @emberRecycleBinPageWillLeaveThisList.
  ///
  /// In en, this message translates to:
  /// **'{label} will leave this list for good. It will still stay deleted — a refresh of {name} will not bring it back — but it can never be restored from here.'**
  String emberRecycleBinPageWillLeaveThisList(String label, String name);

  /// No description provided for @emberRuleBuilderPageSave.
  ///
  /// In en, this message translates to:
  /// **'Save'**
  String get emberRuleBuilderPageSave;

  /// No description provided for @emberSmartGroupsPageASmartGroupGathers.
  ///
  /// In en, this message translates to:
  /// **'A smart group gathers the configs a rule matches into one section of the config list. A config keeps its subscription too — the group is a second home, not a move.'**
  String get emberSmartGroupsPageASmartGroupGathers;

  /// No description provided for @emberSmartGroupsPageConfig.
  ///
  /// In en, this message translates to:
  /// **'{_memberCount} config{_memberCount2}'**
  String emberSmartGroupsPageConfig(String _memberCount, String _memberCount2);

  /// No description provided for @emberSmartGroupsPageGroupNameOptional.
  ///
  /// In en, this message translates to:
  /// **'Group name (optional)'**
  String get emberSmartGroupsPageGroupNameOptional;

  /// No description provided for @emberSmartGroupsPageNoRulesYetAdd.
  ///
  /// In en, this message translates to:
  /// **'No rules yet. Add one — for example, all VLESS configs, or every config under 150 ms.'**
  String get emberSmartGroupsPageNoRulesYetAdd;

  /// No description provided for @emberSmartGroupsPageProtocolVlessVmessTrojan.
  ///
  /// In en, this message translates to:
  /// **'Protocol (vless, vmess, trojan, …)'**
  String get emberSmartGroupsPageProtocolVlessVmessTrojan;

  /// No description provided for @emberSmartGroupsPageTextToMatch.
  ///
  /// In en, this message translates to:
  /// **'Text to match'**
  String get emberSmartGroupsPageTextToMatch;

  /// No description provided for @emberSniSpoofPageAddARule.
  ///
  /// In en, this message translates to:
  /// **'Add a rule'**
  String get emberSniSpoofPageAddARule;

  /// No description provided for @emberSniSpoofPageDeleteRule.
  ///
  /// In en, this message translates to:
  /// **'Delete rule'**
  String get emberSniSpoofPageDeleteRule;

  /// No description provided for @emberSniSpoofPageEditRule.
  ///
  /// In en, this message translates to:
  /// **'Edit rule'**
  String get emberSniSpoofPageEditRule;

  /// No description provided for @emberTrafficHistoryPage24Hours.
  ///
  /// In en, this message translates to:
  /// **'24 hours'**
  String get emberTrafficHistoryPage24Hours;

  /// No description provided for @emberTrafficHistoryPage7Days.
  ///
  /// In en, this message translates to:
  /// **'7 days'**
  String get emberTrafficHistoryPage7Days;

  /// No description provided for @emberTrafficHistoryPageDeletedConfig.
  ///
  /// In en, this message translates to:
  /// **'Deleted config'**
  String get emberTrafficHistoryPageDeletedConfig;

  /// No description provided for @emberTrafficHistoryPageInTheLast.
  ///
  /// In en, this message translates to:
  /// **'{formatBytes} in the last {label}'**
  String emberTrafficHistoryPageInTheLast(String formatBytes, String label);

  /// No description provided for @emberTrafficHistoryPageNothingRecordedYetTraffic.
  ///
  /// In en, this message translates to:
  /// **'Nothing recorded yet. Traffic is recorded while the Traffic history switch is on and a session moves data; older sessions were never recorded.'**
  String get emberTrafficHistoryPageNothingRecordedYetTraffic;

  /// No description provided for @emberTrafficHistoryPageUpDown.
  ///
  /// In en, this message translates to:
  /// **'Up {formatBytes} · Down {formatBytes2}'**
  String emberTrafficHistoryPageUpDown(String formatBytes, String formatBytes2);

  /// No description provided for @emberXrayLogsPageAppliesOnTheNext.
  ///
  /// In en, this message translates to:
  /// **'Applies on the next connect.'**
  String get emberXrayLogsPageAppliesOnTheNext;

  /// No description provided for @emberXrayLogsPageClearAllCoreLogs.
  ///
  /// In en, this message translates to:
  /// **'Clear all core logs? This cannot be undone.'**
  String get emberXrayLogsPageClearAllCoreLogs;

  /// No description provided for @emberXrayLogsPageCoreLogLevel.
  ///
  /// In en, this message translates to:
  /// **'Core log level'**
  String get emberXrayLogsPageCoreLogLevel;

  /// No description provided for @emberXrayLogsPageDraftRule.
  ///
  /// In en, this message translates to:
  /// **'Draft rule'**
  String get emberXrayLogsPageDraftRule;

  /// No description provided for @emberXrayLogsPageEmberDiagnosticsBundle.
  ///
  /// In en, this message translates to:
  /// **'Ember diagnostics bundle'**
  String get emberXrayLogsPageEmberDiagnosticsBundle;

  /// No description provided for @emberXrayLogsPageNoLogsYet.
  ///
  /// In en, this message translates to:
  /// **'No logs yet'**
  String get emberXrayLogsPageNoLogsYet;

  /// No description provided for @emberXrayLogsPageNoTargetFoundIn.
  ///
  /// In en, this message translates to:
  /// **'No target found in that line.'**
  String get emberXrayLogsPageNoTargetFoundIn;

  /// No description provided for @emberXrayLogsPagePasteALogLine.
  ///
  /// In en, this message translates to:
  /// **'Paste a log line'**
  String get emberXrayLogsPagePasteALogLine;

  /// No description provided for @emberXrayLogsPageRuleFromLogLine.
  ///
  /// In en, this message translates to:
  /// **'Rule from log line'**
  String get emberXrayLogsPageRuleFromLogLine;

  /// No description provided for @emberXrayLogsPageRuleSavedVisualRules.
  ///
  /// In en, this message translates to:
  /// **'Rule saved. Visual rules are off — enable them in Settings to apply it.'**
  String get emberXrayLogsPageRuleSavedVisualRules;

  /// No description provided for @emberXrayLogsPageScrollLongLinesSideways.
  ///
  /// In en, this message translates to:
  /// **'Scroll long lines sideways'**
  String get emberXrayLogsPageScrollLongLinesSideways;

  /// No description provided for @emberXrayLogsPageTheLogsCouldNot.
  ///
  /// In en, this message translates to:
  /// **'The logs could not be read. Try Refresh.'**
  String get emberXrayLogsPageTheLogsCouldNot;

  /// No description provided for @emberXrayLogsPageWrapLines.
  ///
  /// In en, this message translates to:
  /// **'Wrap lines'**
  String get emberXrayLogsPageWrapLines;

  /// No description provided for @emberDpiLabPageChooseAConfig.
  ///
  /// In en, this message translates to:
  /// **'Choose a config'**
  String get emberDpiLabPageChooseAConfig;

  /// No description provided for @emberDpiLabPageTheRunWasStopped.
  ///
  /// In en, this message translates to:
  /// **'The run was stopped before the first test.'**
  String get emberDpiLabPageTheRunWasStopped;

  /// No description provided for @emberDpiLabPageTheRunDidNot.
  ///
  /// In en, this message translates to:
  /// **'The run did not start — the Lab may be off, or another Lab run may still be finishing.'**
  String get emberDpiLabPageTheRunDidNot;

  /// No description provided for @emberDpiLabPageTheLabRunCould.
  ///
  /// In en, this message translates to:
  /// **'The Lab run could not finish.'**
  String get emberDpiLabPageTheLabRunCould;

  /// No description provided for @emberDpiLabPageTheWinnerCouldNot.
  ///
  /// In en, this message translates to:
  /// **'The winner could not be saved.'**
  String get emberDpiLabPageTheWinnerCouldNot;

  /// No description provided for @emberDpiLabPageNothingWasRememberedThe.
  ///
  /// In en, this message translates to:
  /// **'Nothing was remembered — the win could not be recorded for this network.'**
  String get emberDpiLabPageNothingWasRememberedThe;

  /// No description provided for @emberDpiLabPageThatPickCouldNot.
  ///
  /// In en, this message translates to:
  /// **'That pick could not be saved.'**
  String get emberDpiLabPageThatPickCouldNot;

  /// No description provided for @emberDpiLabPageNothingWasFiledThe.
  ///
  /// In en, this message translates to:
  /// **'Nothing was filed — the pick could not be recorded for this network.'**
  String get emberDpiLabPageNothingWasFiledThe;

  /// No description provided for @emberDpiLabPageThatConfigIsNo.
  ///
  /// In en, this message translates to:
  /// **'That config is no longer in your list — pick another config to connect.'**
  String get emberDpiLabPageThatConfigIsNo;

  /// No description provided for @emberDpiLabPageAConnectionIsAlready.
  ///
  /// In en, this message translates to:
  /// **'A connection is already in progress.'**
  String get emberDpiLabPageAConnectionIsAlready;

  /// No description provided for @emberDpiLabPageASessionIsPaused.
  ///
  /// In en, this message translates to:
  /// **'A session is paused — resume or disconnect it first, then connect.'**
  String get emberDpiLabPageASessionIsPaused;

  /// No description provided for @emberDpiLabPageAlreadyConnectedToThis.
  ///
  /// In en, this message translates to:
  /// **'Already connected to this config — the remembered strategy applies from the next connect.'**
  String get emberDpiLabPageAlreadyConnectedToThis;

  /// No description provided for @emberDpiLabPageAnotherEngineSessionIs.
  ///
  /// In en, this message translates to:
  /// **'Another engine session is live — disconnect it first, then connect.'**
  String get emberDpiLabPageAnotherEngineSessionIs;

  /// No description provided for @emberDpiLabPageConnectFailed.
  ///
  /// In en, this message translates to:
  /// **'Connect failed: {value}'**
  String emberDpiLabPageConnectFailed(String value);

  /// No description provided for @emberDpiLabPageTheConnectionWasCancelled.
  ///
  /// In en, this message translates to:
  /// **'The connection was cancelled.'**
  String get emberDpiLabPageTheConnectionWasCancelled;

  /// No description provided for @emberDpiLabPageJustNow.
  ///
  /// In en, this message translates to:
  /// **'just now'**
  String get emberDpiLabPageJustNow;

  /// No description provided for @emberDpiLabPageMinAgo.
  ///
  /// In en, this message translates to:
  /// **'{value} min ago'**
  String emberDpiLabPageMinAgo(String value);

  /// No description provided for @emberDpiLabPageHAgo.
  ///
  /// In en, this message translates to:
  /// **'{value} h ago'**
  String emberDpiLabPageHAgo(String value);

  /// No description provided for @emberDpiLabPageDAgo.
  ///
  /// In en, this message translates to:
  /// **'{value} d ago'**
  String emberDpiLabPageDAgo(String value);

  /// No description provided for @emberDpiLabPageStrategyLab.
  ///
  /// In en, this message translates to:
  /// **'‹ STRATEGY LAB'**
  String get emberDpiLabPageStrategyLab;

  /// No description provided for @emberDpiLabPageTestResultsForThe.
  ///
  /// In en, this message translates to:
  /// **'Test results for the selected config'**
  String get emberDpiLabPageTestResultsForThe;

  /// No description provided for @emberDpiLabPageTarget.
  ///
  /// In en, this message translates to:
  /// **'TARGET · {label} · {address}:{latDigits}'**
  String emberDpiLabPageTarget(String label, String address, String latDigits);

  /// No description provided for @emberDpiLabPageAboutTheLab.
  ///
  /// In en, this message translates to:
  /// **'About the Lab'**
  String get emberDpiLabPageAboutTheLab;

  /// No description provided for @emberDpiLabPageClose.
  ///
  /// In en, this message translates to:
  /// **'CLOSE'**
  String get emberDpiLabPageClose;

  /// No description provided for @emberDpiLabPageNetwork.
  ///
  /// In en, this message translates to:
  /// **'Network: {dpiLabNetworkLabel}'**
  String emberDpiLabPageNetwork(String dpiLabNetworkLabel);

  /// No description provided for @emberDpiLabPageASessionIsLive.
  ///
  /// In en, this message translates to:
  /// **'A session is live — discovery uses throwaway test cores and never touches it.'**
  String get emberDpiLabPageASessionIsLive;

  /// No description provided for @emberDpiLabPageABulkDelayTest.
  ///
  /// In en, this message translates to:
  /// **'A bulk delay test is running — Lab tests queue behind it and may take longer.'**
  String get emberDpiLabPageABulkDelayTest;

  /// No description provided for @emberDpiLabPageConfigToTest.
  ///
  /// In en, this message translates to:
  /// **'Config to test'**
  String get emberDpiLabPageConfigToTest;

  /// No description provided for @emberDpiLabPageNoConfigTheLab.
  ///
  /// In en, this message translates to:
  /// **'No config the Lab can test. Its strategies shape the Xray core\'s TLS layer: WireGuard, Hysteria2 and QUIC configs build their own connection layer (QUIC is removed from the core), and sidecar-engine configs are dialed by their own engines — none of those can be shaped or graded honestly here.'**
  String get emberDpiLabPageNoConfigTheLab;

  /// No description provided for @emberDpiLabPageTestsRunOneAt.
  ///
  /// In en, this message translates to:
  /// **'Tests run one at a time — Stop takes effect after the current test finishes (up to ~15 s).'**
  String get emberDpiLabPageTestsRunOneAt;

  /// No description provided for @emberDpiLabPageThePreviousConfigIs.
  ///
  /// In en, this message translates to:
  /// **'The previous config is no longer available — pick another.'**
  String get emberDpiLabPageThePreviousConfigIs;

  /// No description provided for @emberDpiLabPageConfigNotListedWireguard.
  ///
  /// In en, this message translates to:
  /// **'{excluded} config{value} not listed: WireGuard, Hysteria2, QUIC and sidecar-engine configs, which the Lab cannot shape.'**
  String emberDpiLabPageConfigNotListedWireguard(String excluded, String value);

  /// No description provided for @emberDpiLabPageRunDiscovery.
  ///
  /// In en, this message translates to:
  /// **'Run discovery'**
  String get emberDpiLabPageRunDiscovery;

  /// No description provided for @emberDpiLabPageSelectAll.
  ///
  /// In en, this message translates to:
  /// **'Select all'**
  String get emberDpiLabPageSelectAll;

  /// No description provided for @emberDpiLabPageSelectNone.
  ///
  /// In en, this message translates to:
  /// **'Select none'**
  String get emberDpiLabPageSelectNone;

  /// No description provided for @emberDpiLabPageTestOnlyThis.
  ///
  /// In en, this message translates to:
  /// **'Test only this'**
  String get emberDpiLabPageTestOnlyThis;

  /// No description provided for @emberDpiLabPageSoloNoTrafficHeading.
  ///
  /// In en, this message translates to:
  /// **'This strategy carried no traffic'**
  String get emberDpiLabPageSoloNoTrafficHeading;

  /// No description provided for @emberDpiLabPageSoloNoTrafficBody.
  ///
  /// In en, this message translates to:
  /// **'Only {label} was tested in this run — the other strategies were not probed, so this result says nothing about them.'**
  String emberDpiLabPageSoloNoTrafficBody(String label);

  /// No description provided for @emberDpiLabPageTickAtLeastOne.
  ///
  /// In en, this message translates to:
  /// **'Tick at least one strategy below to run.'**
  String get emberDpiLabPageTickAtLeastOne;

  /// No description provided for @emberDpiLabPageTestsAllStrategiesBelow.
  ///
  /// In en, this message translates to:
  /// **'Tests all {length} strategies below.'**
  String emberDpiLabPageTestsAllStrategiesBelow(String length);

  /// No description provided for @emberDpiLabPageTestsOfStrategiesUnticked.
  ///
  /// In en, this message translates to:
  /// **'Tests {labTicked} of {length} strategies — unticked ones keep their saved results.'**
  String emberDpiLabPageTestsOfStrategiesUnticked(
    String labTicked,
    String length,
  );

  /// No description provided for @emberDpiLabPageStrategiesOnThisNetwork.
  ///
  /// In en, this message translates to:
  /// **'Strategies on this network'**
  String get emberDpiLabPageStrategiesOnThisNetwork;

  /// No description provided for @emberDpiLabPageTickTheStrategiesA.
  ///
  /// In en, this message translates to:
  /// **'Tick the strategies a run tests. A result stays saved for this config until its strategy is re-tested.'**
  String get emberDpiLabPageTickTheStrategiesA;

  /// No description provided for @emberDpiLabPageTheZapretEngineRows.
  ///
  /// In en, this message translates to:
  /// **'The “Zapret engine” rows run the real Zapret desync engine (ciadpi) as a local proxy. Its packet-forging techniques — bad-checksum fakes, sequence overlap, RST injection, IP fragmentation and QUIC splitting — need root on Android and are not included.'**
  String get emberDpiLabPageTheZapretEngineRows;

  /// No description provided for @emberDpiLabPageNoEvasionNeededHere.
  ///
  /// In en, this message translates to:
  /// **'No evasion needed here'**
  String get emberDpiLabPageNoEvasionNeededHere;

  /// No description provided for @emberDpiLabPageWhatWorksHere.
  ///
  /// In en, this message translates to:
  /// **'What works here: {label}'**
  String emberDpiLabPageWhatWorksHere(String label);

  /// No description provided for @emberDpiLabPageConfirmedWithAReal.
  ///
  /// In en, this message translates to:
  /// **'{detail} Confirmed with a real check: YouTube loaded through the tunnel in {realMs} ms{value}. The quick test answered in {ms} ms (probes {p0} / {p1} / {p2} ms) — the quick test alone never confirms a strategy.'**
  String emberDpiLabPageConfirmedWithAReal(
    String detail,
    String realMs,
    String value,
    String ms,
    String p0,
    String p1,
    String p2,
  );

  /// No description provided for @emberDpiLabPageRememberedForConnectsOn.
  ///
  /// In en, this message translates to:
  /// **'Remembered for {filedLabel} — connects on this network dial it first.'**
  String emberDpiLabPageRememberedForConnectsOn(String filedLabel);

  /// No description provided for @emberDpiLabPageConnectNow.
  ///
  /// In en, this message translates to:
  /// **'Connect now'**
  String get emberDpiLabPageConnectNow;

  /// No description provided for @emberDpiLabPageRunStopped.
  ///
  /// In en, this message translates to:
  /// **'Run stopped'**
  String get emberDpiLabPageRunStopped;

  /// No description provided for @emberDpiLabPageNoStrategyCarriedTraffic.
  ///
  /// In en, this message translates to:
  /// **'No strategy carried traffic'**
  String get emberDpiLabPageNoStrategyCarriedTraffic;

  /// No description provided for @emberDpiLabPageTheRunWasStopped2.
  ///
  /// In en, this message translates to:
  /// **'The run was stopped before every strategy was tested, so this is not a verdict on the untested ones. Nothing tested before the stop passed the real check.'**
  String get emberDpiLabPageTheRunWasStopped2;

  /// No description provided for @emberDpiLabPageNothingTestedHerePassed.
  ///
  /// In en, this message translates to:
  /// **'Nothing tested here passed the real check on this network. A strategy that answers and then freezes is listed above as exactly that — it is not remembered as a winner. The server may be down, or this network may block the server\'s address itself, which no handshake shape can fix. A strategy above that answered can still be filed from its row as your own pick — recorded as a pick, not as a win.'**
  String get emberDpiLabPageNothingTestedHerePassed;

  /// No description provided for @emberDpiLabPageRememberedNetworks.
  ///
  /// In en, this message translates to:
  /// **'Remembered networks'**
  String get emberDpiLabPageRememberedNetworks;

  /// No description provided for @emberDpiLabPageForgetAll.
  ///
  /// In en, this message translates to:
  /// **'Forget all'**
  String get emberDpiLabPageForgetAll;

  /// No description provided for @emberDpiLabPageStrategyUpdates.
  ///
  /// In en, this message translates to:
  /// **'Strategy updates'**
  String get emberDpiLabPageStrategyUpdates;

  /// No description provided for @emberDpiLabPageNoCommunityStrategiesInstalled.
  ///
  /// In en, this message translates to:
  /// **'No community strategies installed yet. New strategies can arrive from the community feed — no app update needed — and join the list above.'**
  String get emberDpiLabPageNoCommunityStrategiesInstalled;

  /// No description provided for @emberDpiLabPageCommunityStrategInstalledListed.
  ///
  /// In en, this message translates to:
  /// **'{length} community strateg{value} installed{value2}. Listed above; used only while the Lab is on.'**
  String emberDpiLabPageCommunityStrategInstalledListed(
    String length,
    String value,
    String value2,
  );

  /// No description provided for @emberDpiLabPageFindWorkingEndpointsOn.
  ///
  /// In en, this message translates to:
  /// **'Find working endpoints on this network with the SenPaiScanner engine (its own Xray core, anti-DPI probes, neighbour scan). Top results import as ordinary profiles through a template you pick, and are re-checked with the real check — YouTube through the tunnel — before they are shown as working.'**
  String get emberDpiLabPageFindWorkingEndpointsOn;

  /// No description provided for @emberDpiLabPageWorksMs.
  ///
  /// In en, this message translates to:
  /// **'Works · {realMs} ms'**
  String emberDpiLabPageWorksMs(String realMs);

  /// No description provided for @emberDpiLabPageFailedTheRealCheck.
  ///
  /// In en, this message translates to:
  /// **'Failed the real check — YouTube did not load'**
  String get emberDpiLabPageFailedTheRealCheck;

  /// No description provided for @emberDpiLabPageAnsweredTheRealCheck.
  ///
  /// In en, this message translates to:
  /// **'Answered — the real check could not run'**
  String get emberDpiLabPageAnsweredTheRealCheck;

  /// No description provided for @emberDpiLabPageAnswersThenTheSession.
  ///
  /// In en, this message translates to:
  /// **'Answers, then the session freezes'**
  String get emberDpiLabPageAnswersThenTheSession;

  /// No description provided for @emberDpiLabPageAnswersConfirmationCouldNot.
  ///
  /// In en, this message translates to:
  /// **'Answers — confirmation could not run'**
  String get emberDpiLabPageAnswersConfirmationCouldNot;

  /// No description provided for @emberDpiLabPageNotInThisRun.
  ///
  /// In en, this message translates to:
  /// **'Not in this run'**
  String get emberDpiLabPageNotInThisRun;

  /// No description provided for @emberDpiLabPageSaved.
  ///
  /// In en, this message translates to:
  /// **'Saved {ageLabel}{value}'**
  String emberDpiLabPageSaved(String ageLabel, String value);

  /// No description provided for @emberDpiLabPageYourPick.
  ///
  /// In en, this message translates to:
  /// **'Your pick'**
  String get emberDpiLabPageYourPick;

  /// No description provided for @emberDpiLabPageUseThis.
  ///
  /// In en, this message translates to:
  /// **'Use this'**
  String get emberDpiLabPageUseThis;

  /// No description provided for @emberDpiLabPageSortedByPing.
  ///
  /// In en, this message translates to:
  /// **'Sorted by ping — fastest confirmed first.'**
  String get emberDpiLabPageSortedByPing;

  /// No description provided for @emberDpiLabPageDisabledWhileRunning.
  ///
  /// In en, this message translates to:
  /// **'Not available while a Lab run is in progress — stop the run first.'**
  String get emberDpiLabPageDisabledWhileRunning;

  /// No description provided for @emberDpiLabPageRealFailedStage.
  ///
  /// In en, this message translates to:
  /// **'Failed the real check at the {stage} stage — YouTube did not load'**
  String emberDpiLabPageRealFailedStage(String stage);

  /// No description provided for @emberDpiLabPageQuickMs.
  ///
  /// In en, this message translates to:
  /// **'quick test {ms} ms'**
  String emberDpiLabPageQuickMs(String ms);

  /// No description provided for @emberDpiLabPageBlockedUseThis.
  ///
  /// In en, this message translates to:
  /// **'This strategy never answered, so there is nothing to use. Test it again or pick one that answered.'**
  String get emberDpiLabPageBlockedUseThis;

  /// No description provided for @emberDpiLabPageRealChecking.
  ///
  /// In en, this message translates to:
  /// **'Real check: loading YouTube through this strategy…'**
  String get emberDpiLabPageRealChecking;

  /// No description provided for @emberDpiLabPageHeldForRealCheck.
  ///
  /// In en, this message translates to:
  /// **'Passed the quick test — waiting for the real check'**
  String get emberDpiLabPageHeldForRealCheck;

  /// No description provided for @emberDpiLabPageRealCheckPhase.
  ///
  /// In en, this message translates to:
  /// **'Real check: each strategy that passed now loads YouTube through its own test core. The VPN stays exactly as it is — nothing connects by itself.'**
  String get emberDpiLabPageRealCheckPhase;

  /// No description provided for @emberSenpaiPageTheScannerIsNot.
  ///
  /// In en, this message translates to:
  /// **'The scanner is not available.'**
  String get emberSenpaiPageTheScannerIsNot;

  /// No description provided for @emberSenpaiPageScanFirstThereIs.
  ///
  /// In en, this message translates to:
  /// **'Scan first — there is nothing to speed-test.'**
  String get emberSenpaiPageScanFirstThereIs;

  /// No description provided for @emberSenpaiPageTheScannerDidNot.
  ///
  /// In en, this message translates to:
  /// **'The scanner did not start — see its state below.'**
  String get emberSenpaiPageTheScannerDidNot;

  /// No description provided for @emberSenpaiPageSenpai.
  ///
  /// In en, this message translates to:
  /// **'Senpai {endpoint}'**
  String emberSenpaiPageSenpai(String endpoint);

  /// No description provided for @emberSenpaiPageNothingWasImportedThe.
  ///
  /// In en, this message translates to:
  /// **'Nothing was imported — the generated links did not parse.'**
  String get emberSenpaiPageNothingWasImportedThe;

  /// No description provided for @emberSenpaiPageImportedProfileNowRunning.
  ///
  /// In en, this message translates to:
  /// **'Imported {added} profile{value} — now running the real check on them…'**
  String emberSenpaiPageImportedProfileNowRunning(String added, String value);

  /// No description provided for @emberSenpaiPageImportedProfileEmberReal.
  ///
  /// In en, this message translates to:
  /// **'Imported {length} profile{value}: Ember real-checked: {working} working{value2}{value3}. Checked with real test connections through the tunnel.'**
  String emberSenpaiPageImportedProfileEmberReal(
    String length,
    String value,
    String working,
    String value2,
    String value3,
  );

  /// No description provided for @emberSenpaiPageOffByDefaultWhen.
  ///
  /// In en, this message translates to:
  /// **'Off by default. When on, the SenPaiScanner engine scans this network for answering endpoints (public IP sources, neighbour scan, anti-DPI probes with its own Xray core). A long scan lives with the app: if the app is killed mid-scan, the scan’s saved state makes it resumable here — it never dies silently.'**
  String get emberSenpaiPageOffByDefaultWhen;

  /// No description provided for @emberSenpaiPageScan.
  ///
  /// In en, this message translates to:
  /// **'Scan'**
  String get emberSenpaiPageScan;

  /// No description provided for @emberSenpaiPageCandidatesToTry.
  ///
  /// In en, this message translates to:
  /// **'Candidates to try'**
  String get emberSenpaiPageCandidatesToTry;

  /// No description provided for @emberSenpaiPageTimeoutSeconds.
  ///
  /// In en, this message translates to:
  /// **'Timeout (seconds)'**
  String get emberSenpaiPageTimeoutSeconds;

  /// No description provided for @emberSenpaiPagePortsCommaSeparated.
  ///
  /// In en, this message translates to:
  /// **'Ports (comma separated)'**
  String get emberSenpaiPagePortsCommaSeparated;

  /// No description provided for @emberSenpaiPageTargetsOptionalOnePer.
  ///
  /// In en, this message translates to:
  /// **'Targets (optional, one per line)'**
  String get emberSenpaiPageTargetsOptionalOnePer;

  /// No description provided for @emberSenpaiPageTopResultsToKeep.
  ///
  /// In en, this message translates to:
  /// **'Top results to keep'**
  String get emberSenpaiPageTopResultsToKeep;

  /// No description provided for @emberSenpaiPageSpeedTestSizeKib.
  ///
  /// In en, this message translates to:
  /// **'Speed-test size (KiB)'**
  String get emberSenpaiPageSpeedTestSizeKib;

  /// No description provided for @emberSenpaiPageMinimumSpeedMbitS.
  ///
  /// In en, this message translates to:
  /// **'Minimum speed (Mbit/s)'**
  String get emberSenpaiPageMinimumSpeedMbitS;

  /// No description provided for @emberSenpaiPageGentleMode.
  ///
  /// In en, this message translates to:
  /// **'Gentle mode'**
  String get emberSenpaiPageGentleMode;

  /// No description provided for @emberSenpaiPageRequireWebsocket.
  ///
  /// In en, this message translates to:
  /// **'Require WebSocket'**
  String get emberSenpaiPageRequireWebsocket;

  /// No description provided for @emberSenpaiPageNeighbourScan.
  ///
  /// In en, this message translates to:
  /// **'Neighbour scan'**
  String get emberSenpaiPageNeighbourScan;

  /// No description provided for @emberSenpaiPageDirectOnlyTargetsRequired.
  ///
  /// In en, this message translates to:
  /// **'Direct only (targets required)'**
  String get emberSenpaiPageDirectOnlyTargetsRequired;

  /// No description provided for @emberSenpaiPageAntiDpiProbesFinalmask.
  ///
  /// In en, this message translates to:
  /// **'Anti-DPI probes (finalmask + uTLS shaping)'**
  String get emberSenpaiPageAntiDpiProbesFinalmask;

  /// No description provided for @emberSenpaiPageSpeedTestResults.
  ///
  /// In en, this message translates to:
  /// **'Speed-test results'**
  String get emberSenpaiPageSpeedTestResults;

  /// No description provided for @emberSenpaiPageStopSavesState.
  ///
  /// In en, this message translates to:
  /// **'Stop (saves state)'**
  String get emberSenpaiPageStopSavesState;

  /// No description provided for @emberSenpaiPageMeasuringDirectSpeed.
  ///
  /// In en, this message translates to:
  /// **'measuring direct speed'**
  String get emberSenpaiPageMeasuringDirectSpeed;

  /// No description provided for @emberSenpaiPageCheckingAddresses.
  ///
  /// In en, this message translates to:
  /// **'checking addresses'**
  String get emberSenpaiPageCheckingAddresses;

  /// No description provided for @emberSenpaiPageStageTestedHealthyResults.
  ///
  /// In en, this message translates to:
  /// **'Stage: {stage}{value} · tested {tested}/{total} · healthy {healthy} · results {rowsTotal}{value2}{value3}'**
  String emberSenpaiPageStageTestedHealthyResults(
    String stage,
    String value,
    String tested,
    String total,
    String healthy,
    String rowsTotal,
    String value2,
    String value3,
  );

  /// No description provided for @emberSenpaiPageTheScannerBinaryIs.
  ///
  /// In en, this message translates to:
  /// **'The scanner binary is not available in this build.'**
  String get emberSenpaiPageTheScannerBinaryIs;

  /// No description provided for @emberSenpaiPageResults.
  ///
  /// In en, this message translates to:
  /// **'Results'**
  String get emberSenpaiPageResults;

  /// No description provided for @emberSenpaiPageMeasuredByTheScanneru2019s.
  ///
  /// In en, this message translates to:
  /// **'Measured by the scanner’s own Xray — candidates, not verdicts. Import re-checks them with Ember’s real check.'**
  String get emberSenpaiPageMeasuredByTheScanneru2019s;

  /// No description provided for @emberSenpaiPageImportAsProfilesOf.
  ///
  /// In en, this message translates to:
  /// **'Import as profiles of'**
  String get emberSenpaiPageImportAsProfilesOf;

  /// No description provided for @emberSenpaiPageNoTlsVlessVmess.
  ///
  /// In en, this message translates to:
  /// **'No TLS VLESS/VMess/Trojan profile to use as a template yet — import or create one first.'**
  String get emberSenpaiPageNoTlsVlessVmess;

  /// No description provided for @emberSenpaiPageImportTopResults.
  ///
  /// In en, this message translates to:
  /// **'Import top results'**
  String get emberSenpaiPageImportTopResults;

  /// No description provided for @emberSenpaiPageRealCheckPending.
  ///
  /// In en, this message translates to:
  /// **'Real check: pending'**
  String get emberSenpaiPageRealCheckPending;

  /// No description provided for @emberSenpaiPageRealCheckCouldNot.
  ///
  /// In en, this message translates to:
  /// **'Real check: could not run'**
  String get emberSenpaiPageRealCheckCouldNot;

  /// No description provided for @emberSenpaiPageRealCheckMs.
  ///
  /// In en, this message translates to:
  /// **'Real check: {value} ms'**
  String emberSenpaiPageRealCheckMs(String value);

  /// No description provided for @emberSenpaiPageRealCheckFailed.
  ///
  /// In en, this message translates to:
  /// **'Real check: failed'**
  String get emberSenpaiPageRealCheckFailed;

  /// No description provided for @emberCfScannerPageTheHostDidNot.
  ///
  /// In en, this message translates to:
  /// **'The host did not resolve over DoH; probing the curated edges with its name as SNI.'**
  String get emberCfScannerPageTheHostDidNot;

  /// No description provided for @emberCfScannerPageProbingItsResolvedAddresses.
  ///
  /// In en, this message translates to:
  /// **'Probing its {latDigits} resolved addresses plus the curated edges.'**
  String emberCfScannerPageProbingItsResolvedAddresses(String latDigits);

  /// No description provided for @emberCfScannerPageTheScanFailedCheck.
  ///
  /// In en, this message translates to:
  /// **'The scan failed — check the connection and try again.'**
  String get emberCfScannerPageTheScanFailedCheck;

  /// No description provided for @emberCfScannerPageNoEdgeAnsweredFor.
  ///
  /// In en, this message translates to:
  /// **'No edge answered for {host} on this network.'**
  String emberCfScannerPageNoEdgeAnsweredFor(String host);

  /// No description provided for @emberCfScannerPageUse.
  ///
  /// In en, this message translates to:
  /// **'Use {ip}…'**
  String emberCfScannerPageUse(String ip);

  /// No description provided for @emberCfScannerPageAsTheWarpEndpoint.
  ///
  /// In en, this message translates to:
  /// **'As the WARP endpoint'**
  String get emberCfScannerPageAsTheWarpEndpoint;

  /// No description provided for @emberCfScannerPageAsTheMasqueEndpoint.
  ///
  /// In en, this message translates to:
  /// **'As the MASQUE endpoint'**
  String get emberCfScannerPageAsTheMasqueEndpoint;

  /// No description provided for @emberCfScannerPagePinsThisEngineS.
  ///
  /// In en, this message translates to:
  /// **'Pins this engine\'s endpoint to {ip}:2408'**
  String emberCfScannerPagePinsThisEngineS(String ip);

  /// No description provided for @emberCfScannerPageAsTheEmberwarpGateway.
  ///
  /// In en, this message translates to:
  /// **'As the EmberWarp gateway'**
  String get emberCfScannerPageAsTheEmberwarpGateway;

  /// No description provided for @emberCfScannerPagePinsTheEmberwarpGateway.
  ///
  /// In en, this message translates to:
  /// **'Pins the EmberWarp gateway to {ip}:2408'**
  String emberCfScannerPagePinsTheEmberwarpGateway(String ip);

  /// No description provided for @emberCfScannerPageAsAPsiphonCdn.
  ///
  /// In en, this message translates to:
  /// **'As a Psiphon CDN edge'**
  String get emberCfScannerPageAsAPsiphonCdn;

  /// No description provided for @emberCfScannerPageSniOnThePsiphon.
  ///
  /// In en, this message translates to:
  /// **'SNI {host}, on the Psiphon edge list'**
  String emberCfScannerPageSniOnThePsiphon(String host);

  /// No description provided for @emberCfScannerPageCreateANewConfig.
  ///
  /// In en, this message translates to:
  /// **'Create a new config with this address'**
  String get emberCfScannerPageCreateANewConfig;

  /// No description provided for @emberCfScannerPageOpensTheEditorWith.
  ///
  /// In en, this message translates to:
  /// **'Opens the editor with {ip} filled in'**
  String emberCfScannerPageOpensTheEditorWith(String ip);

  /// No description provided for @emberCfScannerPageAsTheAddressOf.
  ///
  /// In en, this message translates to:
  /// **'As the address of a config (SNI and Host stay as they are):'**
  String get emberCfScannerPageAsTheAddressOf;

  /// No description provided for @emberCfScannerPageEndpointPinnedTo2408.
  ///
  /// In en, this message translates to:
  /// **'{value} endpoint pinned to {ip}:2408. Clear it in the engine options to go back to the scan.'**
  String emberCfScannerPageEndpointPinnedTo2408(String value, String ip);

  /// No description provided for @emberCfScannerPageCf.
  ///
  /// In en, this message translates to:
  /// **'CF {ip}'**
  String emberCfScannerPageCf(String ip);

  /// No description provided for @emberCfScannerPageEmberwarpGatewayPinnedTo.
  ///
  /// In en, this message translates to:
  /// **'EmberWarp gateway pinned to {ip}:2408. Clear it in EmberWarp settings to go back to the core scan.'**
  String emberCfScannerPageEmberwarpGatewayPinnedTo(String ip);

  /// No description provided for @emberCfScannerPageAddedToThePsiphon.
  ///
  /// In en, this message translates to:
  /// **'{ip} added to the Psiphon CDN edges.'**
  String emberCfScannerPageAddedToThePsiphon(String ip);

  /// No description provided for @emberCfScannerPageNowUsesItsSni.
  ///
  /// In en, this message translates to:
  /// **'{name} now uses {ip} — its SNI and Host are unchanged.'**
  String emberCfScannerPageNowUsesItsSni(String name, String ip);

  /// No description provided for @emberCfScannerPageCloudflareCleanIp.
  ///
  /// In en, this message translates to:
  /// **'Cloudflare clean IP'**
  String get emberCfScannerPageCloudflareCleanIp;

  /// No description provided for @emberCfScannerPageFindsCloudflareEdgeIps.
  ///
  /// In en, this message translates to:
  /// **'Finds Cloudflare edge IPs that answer from this network, for your own Cloudflare-fronted configs. An edge answers when it takes a TLS handshake for the host and replies to a HEAD request.'**
  String get emberCfScannerPageFindsCloudflareEdgeIps;

  /// No description provided for @emberCfScannerPageSniHost.
  ///
  /// In en, this message translates to:
  /// **'SNI / HOST'**
  String get emberCfScannerPageSniHost;

  /// No description provided for @emberCfScannerPageHostSni.
  ///
  /// In en, this message translates to:
  /// **'Host (SNI)'**
  String get emberCfScannerPageHostSni;

  /// No description provided for @emberCfScannerPageResults.
  ///
  /// In en, this message translates to:
  /// **'RESULTS'**
  String get emberCfScannerPageResults;

  /// No description provided for @emberCfScannerPageNoAnsweringEdgesOn.
  ///
  /// In en, this message translates to:
  /// **'No answering edges on this network.'**
  String get emberCfScannerPageNoAnsweringEdgesOn;

  /// No description provided for @emberCfScannerPageNoEdgeIpsTested.
  ///
  /// In en, this message translates to:
  /// **'No edge IPs tested yet'**
  String get emberCfScannerPageNoEdgeIpsTested;

  /// No description provided for @emberCfScannerPageTapOneToUse.
  ///
  /// In en, this message translates to:
  /// **'Tap one to use it as a profile\'s address. Only the address changes — the SNI and Host stay as they are.'**
  String get emberCfScannerPageTapOneToUse;

  /// No description provided for @emberChainBuilderPageEmberwarpWarp.
  ///
  /// In en, this message translates to:
  /// **'EmberWarp (WARP)'**
  String get emberChainBuilderPageEmberwarpWarp;

  /// No description provided for @emberChainBuilderPageDnsttDnsTunnel.
  ///
  /// In en, this message translates to:
  /// **'DNSTT (DNS tunnel)'**
  String get emberChainBuilderPageDnsttDnsTunnel;

  /// No description provided for @emberChainBuilderPageOlcrtcVideoCallTunnel.
  ///
  /// In en, this message translates to:
  /// **'OLCRTC (video-call tunnel)'**
  String get emberChainBuilderPageOlcrtcVideoCallTunnel;

  /// No description provided for @emberChainBuilderPageGiveTheChainA.
  ///
  /// In en, this message translates to:
  /// **'Give the chain a name.'**
  String get emberChainBuilderPageGiveTheChainA;

  /// No description provided for @emberChainBuilderPageTheFirstHopMust.
  ///
  /// In en, this message translates to:
  /// **'The first hop must be an engine (EmberWarp, Psiphon, DNSTT or OLCRTC) — a config cannot carry another config in this machinery.'**
  String get emberChainBuilderPageTheFirstHopMust;

  /// No description provided for @emberChainBuilderPagePickTheExitConfig.
  ///
  /// In en, this message translates to:
  /// **'Pick the exit config.'**
  String get emberChainBuilderPagePickTheExitConfig;

  /// No description provided for @emberChainBuilderPageThatConfigIsServed.
  ///
  /// In en, this message translates to:
  /// **'That config is served by the sidecar core — a chain underlay cannot carry it. Pick a config the Xray core serves directly.'**
  String get emberChainBuilderPageThatConfigIsServed;

  /// No description provided for @emberChainBuilderPageThatConfigDependsOn.
  ///
  /// In en, this message translates to:
  /// **'That config depends on UDP (WireGuard / QUIC / KCP) — the Psiphon hop cannot carry UDP, so the chain would connect and then silently drop its traffic.'**
  String get emberChainBuilderPageThatConfigDependsOn;

  /// No description provided for @emberChainBuilderPageThatWireguardConfigAlready.
  ///
  /// In en, this message translates to:
  /// **'That WireGuard config already tunnels over a websocket (wstunnel) — stacking the underlay under it is not supported.'**
  String get emberChainBuilderPageThatWireguardConfigAlready;

  /// No description provided for @emberChainBuilderPageChainSaved.
  ///
  /// In en, this message translates to:
  /// **'Chain saved'**
  String get emberChainBuilderPageChainSaved;

  /// No description provided for @emberChainBuilderPageTheExitConfigNo.
  ///
  /// In en, this message translates to:
  /// **'The exit config no longer exists — delete this chain.'**
  String get emberChainBuilderPageTheExitConfigNo;

  /// No description provided for @emberChainBuilderPageChainAppliedForThe.
  ///
  /// In en, this message translates to:
  /// **'Chain applied for the next session — the running session is not chained. Reconnect to use it.'**
  String get emberChainBuilderPageChainAppliedForThe;

  /// No description provided for @emberChainBuilderPageChainAppliedUnderConnect.
  ///
  /// In en, this message translates to:
  /// **'Chain applied: {value} under {name} — connect from Home.'**
  String emberChainBuilderPageChainAppliedUnderConnect(
    String value,
    String name,
  );

  /// No description provided for @emberChainBuilderPageAChainSendsYour.
  ///
  /// In en, this message translates to:
  /// **'A chain sends your traffic through an underlay engine first, then out of the exit config. The first hop must be an engine — the cores cannot stack one config under another.'**
  String get emberChainBuilderPageAChainSendsYour;

  /// No description provided for @emberChainBuilderPageNewChain.
  ///
  /// In en, this message translates to:
  /// **'New chain'**
  String get emberChainBuilderPageNewChain;

  /// No description provided for @emberChainBuilderPageChainName.
  ///
  /// In en, this message translates to:
  /// **'Chain name'**
  String get emberChainBuilderPageChainName;

  /// No description provided for @emberChainBuilderPageFirstHopUnderlayEngine.
  ///
  /// In en, this message translates to:
  /// **'First hop (underlay engine)'**
  String get emberChainBuilderPageFirstHopUnderlayEngine;

  /// No description provided for @emberChainBuilderPageExitConfig.
  ///
  /// In en, this message translates to:
  /// **'Exit config'**
  String get emberChainBuilderPageExitConfig;

  /// No description provided for @emberChainBuilderPagePickAConfig.
  ///
  /// In en, this message translates to:
  /// **'Pick a config'**
  String get emberChainBuilderPagePickAConfig;

  /// No description provided for @emberChainBuilderPageSaveChain.
  ///
  /// In en, this message translates to:
  /// **'Save chain'**
  String get emberChainBuilderPageSaveChain;

  /// No description provided for @emberChainBuilderPageNoSavedChainsYet.
  ///
  /// In en, this message translates to:
  /// **'No saved chains yet.'**
  String get emberChainBuilderPageNoSavedChainsYet;

  /// No description provided for @emberChainBuilderPageDeleteChain.
  ///
  /// In en, this message translates to:
  /// **'Delete chain'**
  String get emberChainBuilderPageDeleteChain;

  /// No description provided for @emberRuleBuilderPageRuleBuilder.
  ///
  /// In en, this message translates to:
  /// **'Rule builder'**
  String get emberRuleBuilderPageRuleBuilder;

  /// No description provided for @emberRuleBuilderPageRuleName.
  ///
  /// In en, this message translates to:
  /// **'Rule name'**
  String get emberRuleBuilderPageRuleName;

  /// No description provided for @emberRuleBuilderPageSendMatchesTo.
  ///
  /// In en, this message translates to:
  /// **'Send matches to'**
  String get emberRuleBuilderPageSendMatchesTo;

  /// No description provided for @emberRuleBuilderPageThisRuleTargetsBypass.
  ///
  /// In en, this message translates to:
  /// **'This rule targets Bypass WARP, but the WARP overlay is off, so the rule is inactive and is not sent to the core.'**
  String get emberRuleBuilderPageThisRuleTargetsBypass;

  /// No description provided for @emberRuleBuilderPageBlockHttpsSvcbLookups.
  ///
  /// In en, this message translates to:
  /// **'Block HTTPS/SVCB lookups'**
  String get emberRuleBuilderPageBlockHttpsSvcbLookups;

  /// No description provided for @emberRuleBuilderPageNotSupportedByThe.
  ///
  /// In en, this message translates to:
  /// **'Not supported by the Xray core yet — HTTPS/SVCB queries cannot be filtered per rule.'**
  String get emberRuleBuilderPageNotSupportedByThe;

  /// No description provided for @emberRuleBuilderPageCompiledRules.
  ///
  /// In en, this message translates to:
  /// **'Compiled rules'**
  String get emberRuleBuilderPageCompiledRules;

  /// No description provided for @emberRuleBuilderPageNoConditionsYetThis.
  ///
  /// In en, this message translates to:
  /// **'No conditions yet — this rule matches nothing.'**
  String get emberRuleBuilderPageNoConditionsYetThis;

  /// No description provided for @emberRuleBuilderPageAllAnd.
  ///
  /// In en, this message translates to:
  /// **'All (AND)'**
  String get emberRuleBuilderPageAllAnd;

  /// No description provided for @emberRuleBuilderPageAnyOr.
  ///
  /// In en, this message translates to:
  /// **'Any (OR)'**
  String get emberRuleBuilderPageAnyOr;

  /// No description provided for @emberRuleBuilderPageNot.
  ///
  /// In en, this message translates to:
  /// **'NOT'**
  String get emberRuleBuilderPageNot;

  /// No description provided for @emberRuleBuilderPageAddCondition.
  ///
  /// In en, this message translates to:
  /// **'Add condition'**
  String get emberRuleBuilderPageAddCondition;

  /// No description provided for @emberRuleBuilderPageAddGroup.
  ///
  /// In en, this message translates to:
  /// **'Add group'**
  String get emberRuleBuilderPageAddGroup;

  /// No description provided for @emberRuleBuilderPageRemoveCondition.
  ///
  /// In en, this message translates to:
  /// **'Remove condition'**
  String get emberRuleBuilderPageRemoveCondition;

  /// No description provided for @emberDnsPresetsPageDnsPresets.
  ///
  /// In en, this message translates to:
  /// **'DNS presets'**
  String get emberDnsPresetsPageDnsPresets;

  /// No description provided for @emberDnsPresetsPageTapAPresetTo.
  ///
  /// In en, this message translates to:
  /// **'Tap a preset to fill the remote DNS field. Providers with a published DoH address fill that URL; the rest fill both addresses. Nothing changes until you tap, and the field itself stays editable for your own value.'**
  String get emberDnsPresetsPageTapAPresetTo;

  /// No description provided for @emberDnsPresetsPageTapAPresetTo2.
  ///
  /// In en, this message translates to:
  /// **'Tap a preset to fill the local DNS field with its first address. Nothing changes until you tap, and the field itself stays editable for your own value.'**
  String get emberDnsPresetsPageTapAPresetTo2;

  /// No description provided for @emberDnsPresetsPageProbedThroughTheCurrent.
  ///
  /// In en, this message translates to:
  /// **'Probed through the current connection.'**
  String get emberDnsPresetsPageProbedThroughTheCurrent;

  /// No description provided for @emberDnsPresetsPageProbedDirectlyNoConnection.
  ///
  /// In en, this message translates to:
  /// **'Probed directly — no connection is up.'**
  String get emberDnsPresetsPageProbedDirectlyNoConnection;

  /// No description provided for @emberDnsPresetsPageAntiSanctionsResolversRun.
  ///
  /// In en, this message translates to:
  /// **'Anti-sanctions resolvers run from inside Iran. They answer on Iranian networks; the private 10.202 addresses never answer from abroad.'**
  String get emberDnsPresetsPageAntiSanctionsResolversRun;

  /// No description provided for @emberDnsttSettingsPageFillInTheResolver.
  ///
  /// In en, this message translates to:
  /// **'Fill in the resolver, the tunnel domain and a valid server public key (64 hex digits) first.'**
  String get emberDnsttSettingsPageFillInTheResolver;

  /// No description provided for @emberDnsttSettingsPageTheDnsttClientIs.
  ///
  /// In en, this message translates to:
  /// **'The DNSTT client is not available in this build.'**
  String get emberDnsttSettingsPageTheDnsttClientIs;

  /// No description provided for @emberDnsttSettingsPageClientRunningListeningOn.
  ///
  /// In en, this message translates to:
  /// **'Client running — listening on 127.0.0.1:{latDigits}.'**
  String emberDnsttSettingsPageClientRunningListeningOn(String latDigits);

  /// No description provided for @emberDnsttSettingsPageClientIsStarting.
  ///
  /// In en, this message translates to:
  /// **'Client is starting…'**
  String get emberDnsttSettingsPageClientIsStarting;

  /// No description provided for @emberDnsttSettingsPageClientStoppedUnexpectedly.
  ///
  /// In en, this message translates to:
  /// **'Client stopped unexpectedly.'**
  String get emberDnsttSettingsPageClientStoppedUnexpectedly;

  /// No description provided for @emberDnsttSettingsPageClientIsNotRunning.
  ///
  /// In en, this message translates to:
  /// **'Client is not running. It starts with the next V2Ray session while DNSTT is the underlay.'**
  String get emberDnsttSettingsPageClientIsNotRunning;

  /// No description provided for @emberDnsttSettingsPageHowDnsttWorks.
  ///
  /// In en, this message translates to:
  /// **'How DNSTT works'**
  String get emberDnsttSettingsPageHowDnsttWorks;

  /// No description provided for @emberDnsttSettingsPageDnsttTunnelsThroughDns.
  ///
  /// In en, this message translates to:
  /// **'DNSTT tunnels through DNS queries to your own server. A dnstt-server must run there with the same tunnel domain and key, forwarding to a SOCKS proxy on that server — the client alone does nothing. Ember runs the client on 127.0.0.1:{latDigits} and dials the V2Ray session through it.'**
  String emberDnsttSettingsPageDnsttTunnelsThroughDns(String latDigits);

  /// No description provided for @emberDnsttSettingsPageResolverTransport.
  ///
  /// In en, this message translates to:
  /// **'Resolver transport'**
  String get emberDnsttSettingsPageResolverTransport;

  /// No description provided for @emberDnsttSettingsPageDnsOverHttps.
  ///
  /// In en, this message translates to:
  /// **'DNS over HTTPS'**
  String get emberDnsttSettingsPageDnsOverHttps;

  /// No description provided for @emberDnsttSettingsPageDnsOverTls.
  ///
  /// In en, this message translates to:
  /// **'DNS over TLS'**
  String get emberDnsttSettingsPageDnsOverTls;

  /// No description provided for @emberDnsttSettingsPagePlainUdpDns.
  ///
  /// In en, this message translates to:
  /// **'Plain UDP DNS'**
  String get emberDnsttSettingsPagePlainUdpDns;

  /// No description provided for @emberDnsttSettingsPageTunnelDomain.
  ///
  /// In en, this message translates to:
  /// **'Tunnel domain'**
  String get emberDnsttSettingsPageTunnelDomain;

  /// No description provided for @emberDnsttSettingsPageServerPublicKey.
  ///
  /// In en, this message translates to:
  /// **'Server public key'**
  String get emberDnsttSettingsPageServerPublicKey;

  /// No description provided for @emberDnsttSettingsPage64HexDigitsFrom.
  ///
  /// In en, this message translates to:
  /// **'64 hex digits, from dnstt-server -gen-key'**
  String get emberDnsttSettingsPage64HexDigitsFrom;

  /// No description provided for @emberDnsttSettingsPageThePublicKeyIs.
  ///
  /// In en, this message translates to:
  /// **'The public key is required — the client refuses to start without it.'**
  String get emberDnsttSettingsPageThePublicKeyIs;

  /// No description provided for @emberDnsttSettingsPagePublicKeyLooksValid.
  ///
  /// In en, this message translates to:
  /// **'Public key looks valid.'**
  String get emberDnsttSettingsPagePublicKeyLooksValid;

  /// No description provided for @emberDnsttSettingsPageNotAValidKey.
  ///
  /// In en, this message translates to:
  /// **'Not a valid key yet: it must be exactly 64 hex digits.'**
  String get emberDnsttSettingsPageNotAValidKey;

  /// No description provided for @emberDnsttSettingsPageClientLogCopied.
  ///
  /// In en, this message translates to:
  /// **'Client log copied'**
  String get emberDnsttSettingsPageClientLogCopied;

  /// No description provided for @emberDnsttSettingsPageCopy.
  ///
  /// In en, this message translates to:
  /// **'Copy'**
  String get emberDnsttSettingsPageCopy;

  /// No description provided for @emberDnsttSettingsPageReadyTheNextV2ray.
  ///
  /// In en, this message translates to:
  /// **'Ready: the next V2Ray session with the DNSTT underlay will start this client.'**
  String get emberDnsttSettingsPageReadyTheNextV2ray;

  /// No description provided for @emberDnsttSettingsPageFillInAllThree.
  ///
  /// In en, this message translates to:
  /// **'Fill in all three server fields to use the DNSTT underlay.'**
  String get emberDnsttSettingsPageFillInAllThree;

  /// No description provided for @emberSniSpoofPageForADomainIn.
  ///
  /// In en, this message translates to:
  /// **'For a domain in this list, the sing-box engine sends a fake TLS hello with the decoy name before the real handshake, so a filter that reads the name sees the decoy. The rule covers the domain and its subdomains. It applies to configs the sing-box engine serves (TUIC, AnyTLS, Snell, Naive and diverted configs).'**
  String get emberSniSpoofPageForADomainIn;

  /// No description provided for @emberSniSpoofPageNoRulesYetAdd.
  ///
  /// In en, this message translates to:
  /// **'No rules yet. Add one — a domain a filter blocks by name, and a harmless name to show it instead.'**
  String get emberSniSpoofPageNoRulesYetAdd;

  /// No description provided for @emberSniSpoofPageCoreDefaultMethod.
  ///
  /// In en, this message translates to:
  /// **'Core default method'**
  String get emberSniSpoofPageCoreDefaultMethod;

  /// No description provided for @emberSniSpoofPageMethod.
  ///
  /// In en, this message translates to:
  /// **'Method: {value}'**
  String emberSniSpoofPageMethod(String value);

  /// No description provided for @emberSniSpoofPageDomainEGExample.
  ///
  /// In en, this message translates to:
  /// **'Domain (e.g. example.com)'**
  String get emberSniSpoofPageDomainEGExample;

  /// No description provided for @emberSniSpoofPageDecoyNameEG.
  ///
  /// In en, this message translates to:
  /// **'Decoy name (e.g. cdn.example.net)'**
  String get emberSniSpoofPageDecoyNameEG;

  /// No description provided for @emberSniSpoofPageCoreDefault.
  ///
  /// In en, this message translates to:
  /// **'Core default'**
  String get emberSniSpoofPageCoreDefault;

  /// No description provided for @emberOlcrtcSettingsPageThatIsNotA.
  ///
  /// In en, this message translates to:
  /// **'That is not a complete olcrtc:// link — it needs a provider, a transport, a room and the 64-hex key.'**
  String get emberOlcrtcSettingsPageThatIsNotA;

  /// No description provided for @emberOlcrtcSettingsPageLinkAppliedReviewAnd.
  ///
  /// In en, this message translates to:
  /// **'Link applied — review and save.'**
  String get emberOlcrtcSettingsPageLinkAppliedReviewAnd;

  /// No description provided for @emberOlcrtcSettingsPageFillInTheRoom.
  ///
  /// In en, this message translates to:
  /// **'Fill in the room and a valid key first.'**
  String get emberOlcrtcSettingsPageFillInTheRoom;

  /// No description provided for @emberOlcrtcSettingsPageOlcrtcLinkCopied.
  ///
  /// In en, this message translates to:
  /// **'olcrtc:// link copied'**
  String get emberOlcrtcSettingsPageOlcrtcLinkCopied;

  /// No description provided for @emberOlcrtcSettingsPageFillInTheRoom2.
  ///
  /// In en, this message translates to:
  /// **'Fill in the room and a valid shared key (64 hex digits) first.'**
  String get emberOlcrtcSettingsPageFillInTheRoom2;

  /// No description provided for @emberOlcrtcSettingsPageFullRoomUrlE.
  ///
  /// In en, this message translates to:
  /// **'Full room URL, e.g. https://meet.jit.si/myroom'**
  String get emberOlcrtcSettingsPageFullRoomUrlE;

  /// No description provided for @emberOlcrtcSettingsPageRoomIdOrLink.
  ///
  /// In en, this message translates to:
  /// **'Room ID or link from Telemost'**
  String get emberOlcrtcSettingsPageRoomIdOrLink;

  /// No description provided for @emberOlcrtcSettingsPageRoomIdFromWbstream.
  ///
  /// In en, this message translates to:
  /// **'Room ID from WBStream'**
  String get emberOlcrtcSettingsPageRoomIdFromWbstream;

  /// No description provided for @emberOlcrtcSettingsPageTheOlcrtcClientIs.
  ///
  /// In en, this message translates to:
  /// **'The OLCRTC client is not available in this build.'**
  String get emberOlcrtcSettingsPageTheOlcrtcClientIs;

  /// No description provided for @emberOlcrtcSettingsPageClientRunningTheCall.
  ///
  /// In en, this message translates to:
  /// **'Client running — the call link is up, listening on 127.0.0.1:{latDigits}.'**
  String emberOlcrtcSettingsPageClientRunningTheCall(String latDigits);

  /// No description provided for @emberOlcrtcSettingsPageClientIsStartingJoining.
  ///
  /// In en, this message translates to:
  /// **'Client is starting (joining the call)…'**
  String get emberOlcrtcSettingsPageClientIsStartingJoining;

  /// No description provided for @emberOlcrtcSettingsPageClientIsNotRunning.
  ///
  /// In en, this message translates to:
  /// **'Client is not running. It starts with the next V2Ray session while OLCRTC is the underlay.'**
  String get emberOlcrtcSettingsPageClientIsNotRunning;

  /// No description provided for @emberOlcrtcSettingsPageHowOlcrtcWorks.
  ///
  /// In en, this message translates to:
  /// **'How OLCRTC works'**
  String get emberOlcrtcSettingsPageHowOlcrtcWorks;

  /// No description provided for @emberOlcrtcSettingsPageOlcrtcHidesTheTunnel.
  ///
  /// In en, this message translates to:
  /// **'OLCRTC hides the tunnel inside a video call. This phone and your server both join the same call room with the same shared key, and the traffic rides the call\'s data/video channels, encrypted end to end. An olcrtc server (the same program in srv mode) must run on your host — the client alone does nothing. Ember runs the client on 127.0.0.1:{latDigits} and dials the V2Ray session through it. Jitsi + Data channel is upstream\'s recommended combination.'**
  String emberOlcrtcSettingsPageOlcrtcHidesTheTunnel(String latDigits);

  /// No description provided for @emberOlcrtcSettingsPageShareLink.
  ///
  /// In en, this message translates to:
  /// **'Share link'**
  String get emberOlcrtcSettingsPageShareLink;

  /// No description provided for @emberOlcrtcSettingsPageOlcrtcLink.
  ///
  /// In en, this message translates to:
  /// **'olcrtc:// link'**
  String get emberOlcrtcSettingsPageOlcrtcLink;

  /// No description provided for @emberOlcrtcSettingsPagePasteALinkTo.
  ///
  /// In en, this message translates to:
  /// **'Paste a link to fill the form below'**
  String get emberOlcrtcSettingsPagePasteALinkTo;

  /// No description provided for @emberOlcrtcSettingsPageApplyLink.
  ///
  /// In en, this message translates to:
  /// **'Apply link'**
  String get emberOlcrtcSettingsPageApplyLink;

  /// No description provided for @emberOlcrtcSettingsPageCopyMyLink.
  ///
  /// In en, this message translates to:
  /// **'Copy my link'**
  String get emberOlcrtcSettingsPageCopyMyLink;

  /// No description provided for @emberOlcrtcSettingsPageCopyBuildsTheLink.
  ///
  /// In en, this message translates to:
  /// **'Copy builds the link from the values in this form.'**
  String get emberOlcrtcSettingsPageCopyBuildsTheLink;

  /// No description provided for @emberOlcrtcSettingsPageYandexTelemost.
  ///
  /// In en, this message translates to:
  /// **'Yandex Telemost'**
  String get emberOlcrtcSettingsPageYandexTelemost;

  /// No description provided for @emberOlcrtcSettingsPageDataChannel.
  ///
  /// In en, this message translates to:
  /// **'Data channel'**
  String get emberOlcrtcSettingsPageDataChannel;

  /// No description provided for @emberOlcrtcSettingsPageVp8VideoChannel.
  ///
  /// In en, this message translates to:
  /// **'VP8 video channel'**
  String get emberOlcrtcSettingsPageVp8VideoChannel;

  /// No description provided for @emberOlcrtcSettingsPageSeiVideoChannel.
  ///
  /// In en, this message translates to:
  /// **'SEI video channel'**
  String get emberOlcrtcSettingsPageSeiVideoChannel;

  /// No description provided for @emberOlcrtcSettingsPageVideoChannelQrTile.
  ///
  /// In en, this message translates to:
  /// **'Video channel (QR/tile)'**
  String get emberOlcrtcSettingsPageVideoChannelQrTile;

  /// No description provided for @emberOlcrtcSettingsPageSharedKey.
  ///
  /// In en, this message translates to:
  /// **'Shared key'**
  String get emberOlcrtcSettingsPageSharedKey;

  /// No description provided for @emberOlcrtcSettingsPage64HexDigitsSame.
  ///
  /// In en, this message translates to:
  /// **'64 hex digits, same as the server'**
  String get emberOlcrtcSettingsPage64HexDigitsSame;

  /// No description provided for @emberOlcrtcSettingsPageTheSharedKeyIs.
  ///
  /// In en, this message translates to:
  /// **'The shared key is required — the client refuses to start without it. Generate one with: openssl rand -hex 32'**
  String get emberOlcrtcSettingsPageTheSharedKeyIs;

  /// No description provided for @emberOlcrtcSettingsPageSharedKeyLooksValid.
  ///
  /// In en, this message translates to:
  /// **'Shared key looks valid.'**
  String get emberOlcrtcSettingsPageSharedKeyLooksValid;

  /// No description provided for @emberOlcrtcSettingsPageProviderTokenOptional.
  ///
  /// In en, this message translates to:
  /// **'Provider token (optional)'**
  String get emberOlcrtcSettingsPageProviderTokenOptional;

  /// No description provided for @emberOlcrtcSettingsPageOnlyForAccountsThat.
  ///
  /// In en, this message translates to:
  /// **'Only for accounts that issue one (WBStream)'**
  String get emberOlcrtcSettingsPageOnlyForAccountsThat;

  /// No description provided for @emberOlcrtcSettingsPageResolverForTheCall.
  ///
  /// In en, this message translates to:
  /// **'Resolver for the call service'**
  String get emberOlcrtcSettingsPageResolverForTheCall;

  /// No description provided for @emberOlcrtcSettingsPageVp8Channel.
  ///
  /// In en, this message translates to:
  /// **'VP8 channel'**
  String get emberOlcrtcSettingsPageVp8Channel;

  /// No description provided for @emberOlcrtcSettingsPageFpsBlankDefault.
  ///
  /// In en, this message translates to:
  /// **'FPS (blank = default)'**
  String get emberOlcrtcSettingsPageFpsBlankDefault;

  /// No description provided for @emberOlcrtcSettingsPageFramesPerTickBlank.
  ///
  /// In en, this message translates to:
  /// **'Frames per tick (blank = default)'**
  String get emberOlcrtcSettingsPageFramesPerTickBlank;

  /// No description provided for @emberOlcrtcSettingsPageSeiChannel.
  ///
  /// In en, this message translates to:
  /// **'SEI channel'**
  String get emberOlcrtcSettingsPageSeiChannel;

  /// No description provided for @emberOlcrtcSettingsPageFragmentSizeBytesBlank.
  ///
  /// In en, this message translates to:
  /// **'Fragment size, bytes (blank = default)'**
  String get emberOlcrtcSettingsPageFragmentSizeBytesBlank;

  /// No description provided for @emberOlcrtcSettingsPageAckTimeoutMsBlank.
  ///
  /// In en, this message translates to:
  /// **'ACK timeout, ms (blank = default)'**
  String get emberOlcrtcSettingsPageAckTimeoutMsBlank;

  /// No description provided for @emberOlcrtcSettingsPageVideoChannel.
  ///
  /// In en, this message translates to:
  /// **'Video channel'**
  String get emberOlcrtcSettingsPageVideoChannel;

  /// No description provided for @emberOlcrtcSettingsPageWidthPxBlankDefault.
  ///
  /// In en, this message translates to:
  /// **'Width, px (blank = default)'**
  String get emberOlcrtcSettingsPageWidthPxBlankDefault;

  /// No description provided for @emberOlcrtcSettingsPageHeightPxBlankDefault.
  ///
  /// In en, this message translates to:
  /// **'Height, px (blank = default)'**
  String get emberOlcrtcSettingsPageHeightPxBlankDefault;

  /// No description provided for @emberOlcrtcSettingsPageCodecQrcodeOrTile.
  ///
  /// In en, this message translates to:
  /// **'Codec: qrcode or tile (blank = default)'**
  String get emberOlcrtcSettingsPageCodecQrcodeOrTile;

  /// No description provided for @emberOlcrtcSettingsPageQrFragmentSizeBlank.
  ///
  /// In en, this message translates to:
  /// **'QR fragment size (blank = default)'**
  String get emberOlcrtcSettingsPageQrFragmentSizeBlank;

  /// No description provided for @emberOlcrtcSettingsPageQrRecoveryLowMedium.
  ///
  /// In en, this message translates to:
  /// **'QR recovery: low/medium/high/highest'**
  String get emberOlcrtcSettingsPageQrRecoveryLowMedium;

  /// No description provided for @emberOlcrtcSettingsPageTileSizePxTile.
  ///
  /// In en, this message translates to:
  /// **'Tile size, px (tile only)'**
  String get emberOlcrtcSettingsPageTileSizePxTile;

  /// No description provided for @emberOlcrtcSettingsPageTileParityTileOnly.
  ///
  /// In en, this message translates to:
  /// **'Tile parity % (tile only)'**
  String get emberOlcrtcSettingsPageTileParityTileOnly;

  /// No description provided for @emberOlcrtcSettingsPageReadyTheNextV2ray.
  ///
  /// In en, this message translates to:
  /// **'Ready: the next V2Ray session with the OLCRTC underlay will start this client.'**
  String get emberOlcrtcSettingsPageReadyTheNextV2ray;

  /// No description provided for @emberOlcrtcSettingsPageFillInTheRoom3.
  ///
  /// In en, this message translates to:
  /// **'Fill in the room and the shared key to use the OLCRTC underlay.'**
  String get emberOlcrtcSettingsPageFillInTheRoom3;

  /// No description provided for @emberIranPages2147ConfigsCutByThe.
  ///
  /// In en, this message translates to:
  /// **'Configs cut by the quarantine rule or the ping sweep live here — disabled, never deleted. Restoring one clears its strike count; it can connect again immediately.'**
  String get emberIranPages2147ConfigsCutByThe;

  /// No description provided for @emberIranPages2147NothingIsQuarantined.
  ///
  /// In en, this message translates to:
  /// **'Nothing is quarantined.'**
  String get emberIranPages2147NothingIsQuarantined;

  /// No description provided for @emberIranPages2147Restore.
  ///
  /// In en, this message translates to:
  /// **'RESTORE'**
  String get emberIranPages2147Restore;

  /// No description provided for @emberIranPages2147TlsHandshakeCompleted.
  ///
  /// In en, this message translates to:
  /// **'TLS handshake completed'**
  String get emberIranPages2147TlsHandshakeCompleted;

  /// No description provided for @emberIranPages2147NoAnswer.
  ///
  /// In en, this message translates to:
  /// **'No answer ({value})'**
  String emberIranPages2147NoAnswer(String value);

  /// No description provided for @emberIranPages2147HandshakeFailed.
  ///
  /// In en, this message translates to:
  /// **'Handshake failed'**
  String get emberIranPages2147HandshakeFailed;

  /// No description provided for @emberIranPages2147ProbingCandidateFronts.
  ///
  /// In en, this message translates to:
  /// **'Probing {length} candidate fronts…'**
  String emberIranPages2147ProbingCandidateFronts(String length);

  /// No description provided for @emberIranPages2147OfFrontsAnsweredA.
  ///
  /// In en, this message translates to:
  /// **'{pass} of {length} fronts answered a TLS handshake on this network. Tap a passer to copy it — paste it as a config\'s SNI in its editor.'**
  String emberIranPages2147OfFrontsAnsweredA(String pass, String length);

  /// No description provided for @emberIranPages2147OnWhitelistStyleFiltering.
  ///
  /// In en, this message translates to:
  /// **'On whitelist-style filtering, only approved names pass. This scan tries a real TLS handshake with each candidate front FROM this network and ranks the ones that answer.'**
  String get emberIranPages2147OnWhitelistStyleFiltering;

  /// No description provided for @emberIranPages2147RunScan.
  ///
  /// In en, this message translates to:
  /// **'RUN SCAN'**
  String get emberIranPages2147RunScan;

  /// No description provided for @emberIranPages2147CopiedPasteItAs.
  ///
  /// In en, this message translates to:
  /// **'{host} copied — paste it as the SNI in a config\'s editor.'**
  String emberIranPages2147CopiedPasteItAs(String host);

  /// No description provided for @emberIranPages2147Blocked.
  ///
  /// In en, this message translates to:
  /// **'Blocked'**
  String get emberIranPages2147Blocked;

  /// No description provided for @emberIranPages2147RealRequest.
  ///
  /// In en, this message translates to:
  /// **'real request'**
  String get emberIranPages2147RealRequest;

  /// No description provided for @emberIranPages2147DnsResolvesTheServer.
  ///
  /// In en, this message translates to:
  /// **'DNS resolves the server name'**
  String get emberIranPages2147DnsResolvesTheServer;

  /// No description provided for @emberIranPages2147DidNotResolve.
  ///
  /// In en, this message translates to:
  /// **'{address} did not resolve.'**
  String emberIranPages2147DidNotResolve(String address);

  /// No description provided for @emberIranPages2147ResolvedTo.
  ///
  /// In en, this message translates to:
  /// **'{address} resolved to {address2}.'**
  String emberIranPages2147ResolvedTo(String address, String address2);

  /// No description provided for @emberIranPages2147WalksTheRunningTunnel.
  ///
  /// In en, this message translates to:
  /// **'Walks the running tunnel rung by rung and names the remedy for the first rung that fails.'**
  String get emberIranPages2147WalksTheRunningTunnel;

  /// No description provided for @emberIranPages2147WalksTheSelectedConfig.
  ///
  /// In en, this message translates to:
  /// **'Walks the selected config rung by rung — DNS, TCP, TLS, first request — and names the remedy for the first rung that fails.'**
  String get emberIranPages2147WalksTheSelectedConfig;

  /// No description provided for @emberIranPages2147RunDiagnosis.
  ///
  /// In en, this message translates to:
  /// **'RUN DIAGNOSIS'**
  String get emberIranPages2147RunDiagnosis;

  /// No description provided for @emberIranPages2147Remedy.
  ///
  /// In en, this message translates to:
  /// **'Remedy: {remedy}'**
  String emberIranPages2147Remedy(String remedy);

  /// No description provided for @emberAutomationPagesEngine.
  ///
  /// In en, this message translates to:
  /// **'Engine {m}'**
  String emberAutomationPagesEngine(String m);

  /// No description provided for @emberAutomationPagesAtLeastOneEngine.
  ///
  /// In en, this message translates to:
  /// **'At least one engine must stay in the chain.'**
  String get emberAutomationPagesAtLeastOneEngine;

  /// No description provided for @emberAutomationPagesCrossEngineFallback.
  ///
  /// In en, this message translates to:
  /// **'Cross-engine fallback'**
  String get emberAutomationPagesCrossEngineFallback;

  /// No description provided for @emberAutomationPagesWhenTheSelectedEngine.
  ///
  /// In en, this message translates to:
  /// **'When the selected engine cannot connect, try the next engine in this order automatically'**
  String get emberAutomationPagesWhenTheSelectedEngine;

  /// No description provided for @emberAutomationPagesTheChainOnlyAdvances.
  ///
  /// In en, this message translates to:
  /// **'The chain only advances when a connect FAILS. A tunnel that connects and later drops is handled by auto-reconnect and the kill switch, not by the chain. Each engine gets its own bounded try; the run stops at the first engine that connects.'**
  String get emberAutomationPagesTheChainOnlyAdvances;

  /// No description provided for @emberAutomationPagesMoveUp.
  ///
  /// In en, this message translates to:
  /// **'Move up'**
  String get emberAutomationPagesMoveUp;

  /// No description provided for @emberAutomationPagesMoveDown.
  ///
  /// In en, this message translates to:
  /// **'Move down'**
  String get emberAutomationPagesMoveDown;

  /// No description provided for @emberAutomationPagesEnginesInTheChain.
  ///
  /// In en, this message translates to:
  /// **'Engines in the chain'**
  String get emberAutomationPagesEnginesInTheChain;

  /// No description provided for @emberAutomationPagesConnectByItselfWhen.
  ///
  /// In en, this message translates to:
  /// **'Connect by itself when a trigger fires below'**
  String get emberAutomationPagesConnectByItselfWhen;

  /// No description provided for @emberAutomationPagesAfterAReboot.
  ///
  /// In en, this message translates to:
  /// **'After a reboot'**
  String get emberAutomationPagesAfterAReboot;

  /// No description provided for @emberAutomationPagesConnectsWhenTheApp.
  ///
  /// In en, this message translates to:
  /// **'Connects when the app next runs after the phone restarts (Android cannot start a VPN before that)'**
  String get emberAutomationPagesConnectsWhenTheApp;

  /// No description provided for @emberAutomationPagesOnUntrustedWiFi.
  ///
  /// In en, this message translates to:
  /// **'On untrusted Wi-Fi'**
  String get emberAutomationPagesOnUntrustedWiFi;

  /// No description provided for @emberAutomationPagesAWiFiNetwork.
  ///
  /// In en, this message translates to:
  /// **'A Wi-Fi network not in the trusted list below counts as untrusted; a network whose name Android does not expose counts as untrusted too'**
  String get emberAutomationPagesAWiFiNetwork;

  /// No description provided for @emberAutomationPagesOnNetworkChange.
  ///
  /// In en, this message translates to:
  /// **'On network change'**
  String get emberAutomationPagesOnNetworkChange;

  /// No description provided for @emberAutomationPagesWhenThePhoneMoves.
  ///
  /// In en, this message translates to:
  /// **'When the phone moves to a different network and nothing is connected. Suppressed on trusted Wi-Fi; mobile-data changes count too.'**
  String get emberAutomationPagesWhenThePhoneMoves;

  /// No description provided for @emberAutomationPagesTrustedWiFiNetworks.
  ///
  /// In en, this message translates to:
  /// **'Trusted Wi-Fi networks'**
  String get emberAutomationPagesTrustedWiFiNetworks;

  /// No description provided for @emberAutomationPagesWiFiNameSsid.
  ///
  /// In en, this message translates to:
  /// **'Wi-Fi name (SSID)'**
  String get emberAutomationPagesWiFiNameSsid;

  /// No description provided for @emberAutomationPagesTheChecksCouldNot.
  ///
  /// In en, this message translates to:
  /// **'The checks could not run on this network.'**
  String get emberAutomationPagesTheChecksCouldNot;

  /// No description provided for @emberAutomationPagesMeasuresHowThisNetwork.
  ///
  /// In en, this message translates to:
  /// **'Measures how this network treats traffic: UDP, DNS answers, TLS names (SNI) and IPv6. Read-only — nothing is changed.'**
  String get emberAutomationPagesMeasuresHowThisNetwork;

  /// No description provided for @emberAutomationPagesRetryChecks.
  ///
  /// In en, this message translates to:
  /// **'Retry checks'**
  String get emberAutomationPagesRetryChecks;

  /// No description provided for @emberAutomationPagesRunChecks.
  ///
  /// In en, this message translates to:
  /// **'Run checks'**
  String get emberAutomationPagesRunChecks;

  /// No description provided for @emberAppLockRalysndEmberIsLocked.
  ///
  /// In en, this message translates to:
  /// **'Ralysnd Ember is locked'**
  String get emberAppLockRalysndEmberIsLocked;

  /// No description provided for @emberAppLockTooManyWrongPins.
  ///
  /// In en, this message translates to:
  /// **'Too many wrong PINs — wait {_cooldownLeft} s'**
  String emberAppLockTooManyWrongPins(String _cooldownLeft);

  /// No description provided for @emberAppLockWrongPinTryAgain.
  ///
  /// In en, this message translates to:
  /// **'Wrong PIN — try again'**
  String get emberAppLockWrongPinTryAgain;

  /// No description provided for @emberAppLockEnterYourPin4.
  ///
  /// In en, this message translates to:
  /// **'Enter your PIN (4–6 digits) to continue'**
  String get emberAppLockEnterYourPin4;

  /// No description provided for @emberAppLockConfirmPin.
  ///
  /// In en, this message translates to:
  /// **'Confirm PIN'**
  String get emberAppLockConfirmPin;

  /// No description provided for @emberAppLockDigit.
  ///
  /// In en, this message translates to:
  /// **'Digit {key}'**
  String emberAppLockDigit(String key);

  /// No description provided for @emberAppLockUseFingerprintOrFace.
  ///
  /// In en, this message translates to:
  /// **'Use fingerprint or face'**
  String get emberAppLockUseFingerprintOrFace;

  /// No description provided for @emberAppLockBiometricDidnTMatch.
  ///
  /// In en, this message translates to:
  /// **'Biometric didn\'t match — enter your PIN'**
  String get emberAppLockBiometricDidnTMatch;

  /// No description provided for @emberAppLockIfYouForgetThe.
  ///
  /// In en, this message translates to:
  /// **'If you forget the PIN, reinstalling the app clears it — your configs live in the app data and are removed with it.'**
  String get emberAppLockIfYouForgetThe;

  /// No description provided for @emberAppLockTheCurrentPinIs.
  ///
  /// In en, this message translates to:
  /// **'The current PIN is wrong — too many attempts; wait for the lock cooldown to pass.'**
  String get emberAppLockTheCurrentPinIs;

  /// No description provided for @emberAppLockTheCurrentPinIs2.
  ///
  /// In en, this message translates to:
  /// **'The current PIN is wrong.'**
  String get emberAppLockTheCurrentPinIs2;

  /// No description provided for @emberAppLockAPinAskedWhen.
  ///
  /// In en, this message translates to:
  /// **'A PIN asked when the app opens. It keeps casual hands out of the app — it is not a vault: anyone with the phone and enough time can clear the app\'s data and start over. Only the PIN\'s hash is stored, never the PIN. Fingerprint or face unlock is available below once a PIN is set — the PIN always still works if biometrics fail.'**
  String get emberAppLockAPinAskedWhen;

  /// No description provided for @emberAppLockCurrentPin.
  ///
  /// In en, this message translates to:
  /// **'Current PIN'**
  String get emberAppLockCurrentPin;

  /// No description provided for @emberAppLockNewPin46.
  ///
  /// In en, this message translates to:
  /// **'New PIN (4–6 digits)'**
  String get emberAppLockNewPin46;

  /// No description provided for @emberAppLockPin46Digits.
  ///
  /// In en, this message translates to:
  /// **'PIN (4–6 digits)'**
  String get emberAppLockPin46Digits;

  /// No description provided for @emberAppLockChangePin.
  ///
  /// In en, this message translates to:
  /// **'Change PIN'**
  String get emberAppLockChangePin;

  /// No description provided for @emberAppLockSetPin.
  ///
  /// In en, this message translates to:
  /// **'Set PIN'**
  String get emberAppLockSetPin;

  /// No description provided for @emberAppLockTooManyWrongPins2.
  ///
  /// In en, this message translates to:
  /// **'Too many wrong PINs — wait for the lock cooldown to pass.'**
  String get emberAppLockTooManyWrongPins2;

  /// No description provided for @emberAppLockAPinIs4.
  ///
  /// In en, this message translates to:
  /// **'A PIN is 4 to 6 digits, digits only.'**
  String get emberAppLockAPinIs4;

  /// No description provided for @emberAppLockPinSetItIs.
  ///
  /// In en, this message translates to:
  /// **'PIN set. It is asked when the app opens.'**
  String get emberAppLockPinSetItIs;

  /// No description provided for @emberAppLockRemovePin.
  ///
  /// In en, this message translates to:
  /// **'Remove PIN'**
  String get emberAppLockRemovePin;

  /// No description provided for @emberAppLockAppLockRemoved.
  ///
  /// In en, this message translates to:
  /// **'App lock removed.'**
  String get emberAppLockAppLockRemoved;

  /// No description provided for @emberAppLockBiometricUnlock.
  ///
  /// In en, this message translates to:
  /// **'Biometric unlock'**
  String get emberAppLockBiometricUnlock;

  /// No description provided for @emberAppLockCheckingThisDevice.
  ///
  /// In en, this message translates to:
  /// **'Checking this device…'**
  String get emberAppLockCheckingThisDevice;

  /// No description provided for @emberAppLockFingerprintOrFaceInstead.
  ///
  /// In en, this message translates to:
  /// **'Fingerprint or face instead of the PIN when the app opens. The PIN always still works.'**
  String get emberAppLockFingerprintOrFaceInstead;

  /// No description provided for @emberAppLockBiometricsArenTAvailable.
  ///
  /// In en, this message translates to:
  /// **'Biometrics aren\'t available on this device — set up a fingerprint or face in Android Settings first.'**
  String get emberAppLockBiometricsArenTAvailable;

  /// No description provided for @emberAetherPagesWarpInWarp.
  ///
  /// In en, this message translates to:
  /// **'WARP in WARP'**
  String get emberAetherPagesWarpInWarp;

  /// No description provided for @emberAetherPagesMasqueInMasque.
  ///
  /// In en, this message translates to:
  /// **'MASQUE in MASQUE'**
  String get emberAetherPagesMasqueInMasque;

  /// No description provided for @emberAetherPagesCloudflareWarp.
  ///
  /// In en, this message translates to:
  /// **'CLOUDFLARE · WARP'**
  String get emberAetherPagesCloudflareWarp;

  /// No description provided for @emberAetherPagesCloudflareMasque.
  ///
  /// In en, this message translates to:
  /// **'CLOUDFLARE · MASQUE'**
  String get emberAetherPagesCloudflareMasque;

  /// No description provided for @emberAetherPagesCloudflareWireguard.
  ///
  /// In en, this message translates to:
  /// **'CLOUDFLARE · WIREGUARD'**
  String get emberAetherPagesCloudflareWireguard;

  /// No description provided for @emberAetherPagesCloudflareWarpInWarp.
  ///
  /// In en, this message translates to:
  /// **'CLOUDFLARE · WARP IN WARP'**
  String get emberAetherPagesCloudflareWarpInWarp;

  /// No description provided for @emberAetherPagesCloudflareMasqueInMasque.
  ///
  /// In en, this message translates to:
  /// **'CLOUDFLARE · MASQUE IN MASQUE'**
  String get emberAetherPagesCloudflareMasqueInMasque;

  /// No description provided for @emberAetherPagesEndpoint.
  ///
  /// In en, this message translates to:
  /// **'Endpoint {server}{value}'**
  String emberAetherPagesEndpoint(String server, String value);

  /// No description provided for @emberAetherPagesIdentityReadyTheEngine.
  ///
  /// In en, this message translates to:
  /// **'Identity ready — the engine scans and picks an endpoint when it connects.'**
  String get emberAetherPagesIdentityReadyTheEngine;

  /// No description provided for @emberAetherPagesNoIdentityYetThe.
  ///
  /// In en, this message translates to:
  /// **'No identity yet — the first connect registers one (free and anonymous).'**
  String get emberAetherPagesNoIdentityYetThe;

  /// No description provided for @emberAetherPagesObfuscation.
  ///
  /// In en, this message translates to:
  /// **'Obfuscation: {profile}'**
  String emberAetherPagesObfuscation(String profile);

  /// No description provided for @emberAetherPagesMostProbesFailedWith.
  ///
  /// In en, this message translates to:
  /// **'Most probes failed with: {probeTopReason}'**
  String emberAetherPagesMostProbesFailedWith(String probeTopReason);

  /// No description provided for @emberAetherPagesTheEngineStillReports.
  ///
  /// In en, this message translates to:
  /// **'The engine still reports this session up, but repeated checks through it are failing — the tunnel may have stopped carrying traffic.'**
  String get emberAetherPagesTheEngineStillReports;

  /// No description provided for @emberAetherPagesDeepSearch.
  ///
  /// In en, this message translates to:
  /// **'Deep search'**
  String get emberAetherPagesDeepSearch;

  /// No description provided for @emberAetherPagesExitUnverified.
  ///
  /// In en, this message translates to:
  /// **'Exit unverified'**
  String get emberAetherPagesExitUnverified;

  /// No description provided for @emberAetherPagesWarp.
  ///
  /// In en, this message translates to:
  /// **'WARP ?'**
  String get emberAetherPagesWarp;

  /// No description provided for @emberAetherPagesTheTunnelIsCarrying.
  ///
  /// In en, this message translates to:
  /// **'The tunnel is carrying your traffic, but the exit check did not answer, so the exit is not confirmed as WARP.'**
  String get emberAetherPagesTheTunnelIsCarrying;

  /// No description provided for @emberAetherPagesLastCheck.
  ///
  /// In en, this message translates to:
  /// **'Last check: {error}'**
  String emberAetherPagesLastCheck(String error);

  /// No description provided for @emberAetherPagesTheEngineReportedAn.
  ///
  /// In en, this message translates to:
  /// **'The engine reported an error — the detail is in the engine log.'**
  String get emberAetherPagesTheEngineReportedAn;

  /// No description provided for @emberAetherPagesShowAll.
  ///
  /// In en, this message translates to:
  /// **'Show all'**
  String get emberAetherPagesShowAll;

  /// No description provided for @emberAetherPagesRegisterBothWarpSlots.
  ///
  /// In en, this message translates to:
  /// **'Register both WARP slots, scan their endpoints and pin the winners in one go.'**
  String get emberAetherPagesRegisterBothWarpSlots;

  /// No description provided for @emberAetherPagesQuickStartRunning.
  ///
  /// In en, this message translates to:
  /// **'Quick start running…'**
  String get emberAetherPagesQuickStartRunning;

  /// No description provided for @emberAetherPagesQuickStart.
  ///
  /// In en, this message translates to:
  /// **'Quick start'**
  String get emberAetherPagesQuickStart;

  /// No description provided for @emberAetherPagesQuickStartFinished.
  ///
  /// In en, this message translates to:
  /// **'Quick start finished'**
  String get emberAetherPagesQuickStartFinished;

  /// No description provided for @emberAetherPagesQuickStartCouldNot.
  ///
  /// In en, this message translates to:
  /// **'Quick start could not run'**
  String get emberAetherPagesQuickStartCouldNot;

  /// No description provided for @emberAetherPagesCloudflareWarp2.
  ///
  /// In en, this message translates to:
  /// **'Cloudflare WARP'**
  String get emberAetherPagesCloudflareWarp2;

  /// No description provided for @emberAetherPagesWarpRunsOverWireguard.
  ///
  /// In en, this message translates to:
  /// **'WARP runs over WireGuard — there is no carrier transport to choose for this slot.'**
  String get emberAetherPagesWarpRunsOverWireguard;

  /// No description provided for @emberAetherPagesScanProfile.
  ///
  /// In en, this message translates to:
  /// **'Scan profile'**
  String get emberAetherPagesScanProfile;

  /// No description provided for @emberAetherPagesNoiseProfile.
  ///
  /// In en, this message translates to:
  /// **'Noise profile'**
  String get emberAetherPagesNoiseProfile;

  /// No description provided for @emberAetherPagesAddressFamily.
  ///
  /// In en, this message translates to:
  /// **'Address family'**
  String get emberAetherPagesAddressFamily;

  /// No description provided for @emberAetherPagesPinnedEndpoint.
  ///
  /// In en, this message translates to:
  /// **'Pinned endpoint {peer}'**
  String emberAetherPagesPinnedEndpoint(String peer);

  /// No description provided for @emberAetherPagesBestEndpoint.
  ///
  /// In en, this message translates to:
  /// **'Best endpoint: {server}{value}'**
  String emberAetherPagesBestEndpoint(String server, String value);

  /// No description provided for @emberAetherPagesTheScanFinished.
  ///
  /// In en, this message translates to:
  /// **'The scan finished'**
  String get emberAetherPagesTheScanFinished;

  /// No description provided for @emberAetherPagesTheScanFailed.
  ///
  /// In en, this message translates to:
  /// **'The scan failed'**
  String get emberAetherPagesTheScanFailed;

  /// No description provided for @emberAetherPagesPinScannedEndpoint.
  ///
  /// In en, this message translates to:
  /// **'Pin scanned endpoint'**
  String get emberAetherPagesPinScannedEndpoint;

  /// No description provided for @emberAetherPagesTheRegisteredWarpIdentity.
  ///
  /// In en, this message translates to:
  /// **'The registered WARP identity is discarded. The next connect registers a fresh one.'**
  String get emberAetherPagesTheRegisteredWarpIdentity;

  /// No description provided for @emberAetherPagesIdentityClearedTheNext.
  ///
  /// In en, this message translates to:
  /// **'Identity cleared — the next connect registers a fresh one'**
  String get emberAetherPagesIdentityClearedTheNext;

  /// No description provided for @emberAetherPagesProtocol.
  ///
  /// In en, this message translates to:
  /// **'Protocol'**
  String get emberAetherPagesProtocol;

  /// No description provided for @emberAetherPagesCloudflareWarpOverWireguard.
  ///
  /// In en, this message translates to:
  /// **'Cloudflare WARP over WireGuard, scanned endpoints.'**
  String get emberAetherPagesCloudflareWarpOverWireguard;

  /// No description provided for @emberAetherPagesTwoNestedWarpTunnels.
  ///
  /// In en, this message translates to:
  /// **'Two nested WARP tunnels — the inner one hides the outer one’s exit.'**
  String get emberAetherPagesTwoNestedWarpTunnels;

  /// No description provided for @emberAetherPagesTwoNestedMasqueTunnels.
  ///
  /// In en, this message translates to:
  /// **'Two nested MASQUE tunnels on the one carrier — a different exit address.'**
  String get emberAetherPagesTwoNestedMasqueTunnels;

  /// No description provided for @emberAetherPagesCloudflareWarpOverMasque.
  ///
  /// In en, this message translates to:
  /// **'Cloudflare WARP over MASQUE (HTTP/3 or HTTP/2), with the firewall noise profile.'**
  String get emberAetherPagesCloudflareWarpOverMasque;

  /// No description provided for @emberAetherPagesTransport.
  ///
  /// In en, this message translates to:
  /// **'Transport'**
  String get emberAetherPagesTransport;

  /// No description provided for @emberAetherPagesRemembersTheCarrierThat.
  ///
  /// In en, this message translates to:
  /// **'Remembers the carrier that worked on this network — HTTP/2 where that is what connected, HTTP/3 otherwise.'**
  String get emberAetherPagesRemembersTheCarrierThat;

  /// No description provided for @emberAetherPagesFragmentTheHttp2.
  ///
  /// In en, this message translates to:
  /// **'Fragment the HTTP/2 handshake'**
  String get emberAetherPagesFragmentTheHttp2;

  /// No description provided for @emberAetherPagesKeepaliveSeconds.
  ///
  /// In en, this message translates to:
  /// **'Keepalive (seconds)'**
  String get emberAetherPagesKeepaliveSeconds;

  /// No description provided for @emberAetherPagesResetIdentities.
  ///
  /// In en, this message translates to:
  /// **'Reset identities'**
  String get emberAetherPagesResetIdentities;

  /// No description provided for @emberAetherPagesResetIdentities2.
  ///
  /// In en, this message translates to:
  /// **'Reset identities?'**
  String get emberAetherPagesResetIdentities2;

  /// No description provided for @emberAetherPagesTheRegisteredIdentitiesAre.
  ///
  /// In en, this message translates to:
  /// **'The registered identities are discarded. The next connect registers fresh ones.'**
  String get emberAetherPagesTheRegisteredIdentitiesAre;

  /// No description provided for @emberAetherPagesIdentitiesClearedTheNext.
  ///
  /// In en, this message translates to:
  /// **'Identities cleared — the next connect registers fresh ones'**
  String get emberAetherPagesIdentitiesClearedTheNext;

  /// No description provided for @emberAetherPagesEchEncryptedClientHello.
  ///
  /// In en, this message translates to:
  /// **'ECH (Encrypted Client Hello)'**
  String get emberAetherPagesEchEncryptedClientHello;

  /// No description provided for @emberAetherPagesHandedToTheEngine.
  ///
  /// In en, this message translates to:
  /// **'Handed to the engine as-is. Leave empty for the engine default.'**
  String get emberAetherPagesHandedToTheEngine;

  /// No description provided for @emberAetherPagesEngineDefault.
  ///
  /// In en, this message translates to:
  /// **'Engine default'**
  String get emberAetherPagesEngineDefault;

  /// No description provided for @emberAetherPagesWarpOptions.
  ///
  /// In en, this message translates to:
  /// **'WARP options'**
  String get emberAetherPagesWarpOptions;

  /// No description provided for @emberAetherPagesMasqueOptions.
  ///
  /// In en, this message translates to:
  /// **'MASQUE options'**
  String get emberAetherPagesMasqueOptions;

  /// No description provided for @emberAetherPagesFragmentAppliesWhenA.
  ///
  /// In en, this message translates to:
  /// **'Fragment applies when a fixed HTTP/2 transport is chosen — Auto walks its own ladder.'**
  String get emberAetherPagesFragmentAppliesWhenA;

  /// No description provided for @emberAetherPagesCustomValueSet.
  ///
  /// In en, this message translates to:
  /// **'Custom value set'**
  String get emberAetherPagesCustomValueSet;

  /// No description provided for @emberAetherPagesEdit.
  ///
  /// In en, this message translates to:
  /// **'Edit'**
  String get emberAetherPagesEdit;

  /// No description provided for @emberAetherPagesCleanIpScanner.
  ///
  /// In en, this message translates to:
  /// **'Clean-IP scanner'**
  String get emberAetherPagesCleanIpScanner;

  /// No description provided for @emberAetherPagesFindACloudflareEdge.
  ///
  /// In en, this message translates to:
  /// **'Find a Cloudflare edge that answers from this network and pin it as this engine\'s endpoint.'**
  String get emberAetherPagesFindACloudflareEdge;

  /// No description provided for @emberAetherPagesOpenTheCfScanner.
  ///
  /// In en, this message translates to:
  /// **'Open the CF scanner'**
  String get emberAetherPagesOpenTheCfScanner;

  /// No description provided for @emberAetherPagesEmberwarpProfile.
  ///
  /// In en, this message translates to:
  /// **'EmberWarp profile'**
  String get emberAetherPagesEmberwarpProfile;

  /// No description provided for @emberAetherPagesADifferentSlotThe.
  ///
  /// In en, this message translates to:
  /// **'A different slot: the standalone EmberWarp card and the V2Ray underlay. Its settings live on their own page.'**
  String get emberAetherPagesADifferentSlotThe;

  /// No description provided for @emberAetherPagesOpenEmberwarpSettings.
  ///
  /// In en, this message translates to:
  /// **'Open EmberWarp settings'**
  String get emberAetherPagesOpenEmberwarpSettings;

  /// No description provided for @emberAetherPagesWarpEndpoints.
  ///
  /// In en, this message translates to:
  /// **'WARP endpoints'**
  String get emberAetherPagesWarpEndpoints;

  /// No description provided for @emberAetherPagesCurrentEndpoint.
  ///
  /// In en, this message translates to:
  /// **'Current endpoint: {server}{value}'**
  String emberAetherPagesCurrentEndpoint(String server, String value);

  /// No description provided for @emberAetherPagesLastScanPicked.
  ///
  /// In en, this message translates to:
  /// **'Last scan picked {server}{value}'**
  String emberAetherPagesLastScanPicked(String server, String value);

  /// No description provided for @emberAetherPagesNoEndpointYetThe.
  ///
  /// In en, this message translates to:
  /// **'No endpoint yet — the engine scans Cloudflare’s edge when it connects, and keeps the fastest that carries traffic.'**
  String get emberAetherPagesNoEndpointYetThe;

  /// No description provided for @emberAetherPagesScanningTriesModeOver.
  ///
  /// In en, this message translates to:
  /// **'Scanning tries {_scanLabel} mode over {value}{value2}.'**
  String emberAetherPagesScanningTriesModeOver(
    String _scanLabel,
    String value,
    String value2,
  );

  /// No description provided for @emberAetherPagesScanNow.
  ///
  /// In en, this message translates to:
  /// **'Scan now'**
  String get emberAetherPagesScanNow;

  /// No description provided for @emberAetherPagesBestEndpoint2.
  ///
  /// In en, this message translates to:
  /// **'Best endpoint: {server}'**
  String emberAetherPagesBestEndpoint2(String server);

  /// No description provided for @emberAetherPagesDisconnectBeforeScanning.
  ///
  /// In en, this message translates to:
  /// **'disconnect before scanning'**
  String get emberAetherPagesDisconnectBeforeScanning;

  /// No description provided for @emberAetherPagesDisconnectBeforeScanning2.
  ///
  /// In en, this message translates to:
  /// **'Disconnect before scanning'**
  String get emberAetherPagesDisconnectBeforeScanning2;

  /// No description provided for @emberAetherPagesPinThisEndpoint.
  ///
  /// In en, this message translates to:
  /// **'Pin this endpoint'**
  String get emberAetherPagesPinThisEndpoint;

  /// No description provided for @emberAetherPagesUnpinEndpoint.
  ///
  /// In en, this message translates to:
  /// **'Unpin endpoint'**
  String get emberAetherPagesUnpinEndpoint;

  /// No description provided for @emberAetherPagesCloudflareWarpFree.
  ///
  /// In en, this message translates to:
  /// **'Cloudflare WARP • free'**
  String get emberAetherPagesCloudflareWarpFree;

  /// No description provided for @emberAetherPagesNoAccountTheEngine.
  ///
  /// In en, this message translates to:
  /// **'No account — the engine registers an anonymous WARP identity on this device and keeps it. The identity lives on this device only: it cannot be exported or transferred, and a new device registers a fresh one.'**
  String get emberAetherPagesNoAccountTheEngine;

  /// No description provided for @emberAetherPagesIdentityRegisteredOnThis.
  ///
  /// In en, this message translates to:
  /// **'Identity: registered on this device'**
  String get emberAetherPagesIdentityRegisteredOnThis;

  /// No description provided for @emberAetherPagesIdentityNotRegisteredYet.
  ///
  /// In en, this message translates to:
  /// **'Identity: not registered yet'**
  String get emberAetherPagesIdentityNotRegisteredYet;

  /// No description provided for @emberAetherPagesExit.
  ///
  /// In en, this message translates to:
  /// **'Exit: {value}{value2}{value3}'**
  String emberAetherPagesExit(String value, String value2, String value3);

  /// No description provided for @emberAssistantPageAssistantReadsAreOn.
  ///
  /// In en, this message translates to:
  /// **'Assistant reads are ON: an assistant may run the checks below.'**
  String get emberAssistantPageAssistantReadsAreOn;

  /// No description provided for @emberAssistantPageAssistantReadsAreOff.
  ///
  /// In en, this message translates to:
  /// **'Assistant reads are OFF: an assistant cannot check anything. Turn on \"Assistant can check\" in Settings to allow it.'**
  String get emberAssistantPageAssistantReadsAreOff;

  /// No description provided for @emberAssistantPageAssistantChangesAreOn.
  ///
  /// In en, this message translates to:
  /// **'Assistant changes are ON: an assistant may switch the exit.'**
  String get emberAssistantPageAssistantChangesAreOn;

  /// No description provided for @emberAssistantPageAssistantChangesAreOff.
  ///
  /// In en, this message translates to:
  /// **'Assistant changes are OFF: an assistant cannot switch the exit. Turn on \"Assistant can switch exits\" in Settings to allow it.'**
  String get emberAssistantPageAssistantChangesAreOff;

  /// No description provided for @emberAssistantPageHostToCheck.
  ///
  /// In en, this message translates to:
  /// **'Host to check'**
  String get emberAssistantPageHostToCheck;

  /// No description provided for @emberAssistantPageCheckAddress.
  ///
  /// In en, this message translates to:
  /// **'Check address'**
  String get emberAssistantPageCheckAddress;

  /// No description provided for @emberAssistantPageThroughTheTunnel.
  ///
  /// In en, this message translates to:
  /// **'Through the tunnel: {value}'**
  String emberAssistantPageThroughTheTunnel(String value);

  /// No description provided for @emberAssistantPageDirect.
  ///
  /// In en, this message translates to:
  /// **'Direct: {value}'**
  String emberAssistantPageDirect(String value);

  /// No description provided for @emberAssistantPageExitInfo.
  ///
  /// In en, this message translates to:
  /// **'Exit info'**
  String get emberAssistantPageExitInfo;

  /// No description provided for @emberAssistantPageNoExits.
  ///
  /// In en, this message translates to:
  /// **'No exits.'**
  String get emberAssistantPageNoExits;

  /// No description provided for @emberAssistantPageListExits.
  ///
  /// In en, this message translates to:
  /// **'List exits'**
  String get emberAssistantPageListExits;

  /// No description provided for @emberBatteryReportMin.
  ///
  /// In en, this message translates to:
  /// **'{minutes} min'**
  String emberBatteryReportMin(String minutes);

  /// No description provided for @emberBatteryReportH.
  ///
  /// In en, this message translates to:
  /// **'{hours} h'**
  String emberBatteryReportH(String hours);

  /// No description provided for @emberBatteryReportHMin.
  ///
  /// In en, this message translates to:
  /// **'{hours} h {rest} min'**
  String emberBatteryReportHMin(String hours, String rest);

  /// No description provided for @emberBatteryReportBatteryUsage.
  ///
  /// In en, this message translates to:
  /// **'Battery usage'**
  String get emberBatteryReportBatteryUsage;

  /// No description provided for @emberBatteryReportAndroidDoesNotTell.
  ///
  /// In en, this message translates to:
  /// **'Android does not tell an app how much battery the app itself used. What this report measures is the device\'s battery level when each session started and ended — since Ember runs one engine at a time, that drain is attributed to the engine that was connected. The screen, other apps and the radios share the same window, so treat these numbers as an estimate for comparing engines, not a meter reading.'**
  String get emberBatteryReportAndroidDoesNotTell;

  /// No description provided for @emberBatteryReportNoSessionsRecordedYet.
  ///
  /// In en, this message translates to:
  /// **'No sessions recorded yet. Sessions of 30 seconds or longer are recorded while this report is on.'**
  String get emberBatteryReportNoSessionsRecordedYet;

  /// No description provided for @emberBatteryReportClearHistory.
  ///
  /// In en, this message translates to:
  /// **'Clear history'**
  String get emberBatteryReportClearHistory;

  /// No description provided for @emberBatteryReportSessionConnected.
  ///
  /// In en, this message translates to:
  /// **'{sessions} session{value} · {formatBatteryDuration} connected'**
  String emberBatteryReportSessionConnected(
    String sessions,
    String value,
    String formatBatteryDuration,
  );

  /// No description provided for @emberBatteryReportBatteryLevelWasNot.
  ///
  /// In en, this message translates to:
  /// **'Battery level was not readable for these sessions.'**
  String get emberBatteryReportBatteryLevelWasNot;

  /// No description provided for @emberBatteryReportBatteryGainedInThese.
  ///
  /// In en, this message translates to:
  /// **'Battery gained in these windows: +{value}% (the device was charging){value2}'**
  String emberBatteryReportBatteryGainedInThese(String value, String value2);

  /// No description provided for @emberBatteryReportBatteryDrainedInThese.
  ///
  /// In en, this message translates to:
  /// **'Battery drained in these windows: {drainedPct}%{value}'**
  String emberBatteryReportBatteryDrainedInThese(
    String drainedPct,
    String value,
  );

  /// No description provided for @emberDailyReportPageProblemsRecordedTodayThe.
  ///
  /// In en, this message translates to:
  /// **'Problems recorded today ({year}-{value}-{value2}). The journal keeps a rolling 7 days and never records addresses, links or credentials — only what kind of problem, on which named config, and why.'**
  String emberDailyReportPageProblemsRecordedTodayThe(
    String year,
    String value,
    String value2,
  );

  /// No description provided for @emberDailyReportPageSendProblemReport.
  ///
  /// In en, this message translates to:
  /// **'Send problem report'**
  String get emberDailyReportPageSendProblemReport;

  /// No description provided for @emberDailyReportPageEmberProblemReport.
  ///
  /// In en, this message translates to:
  /// **'Ember problem report'**
  String get emberDailyReportPageEmberProblemReport;

  /// No description provided for @emberDailyReportPageNoProblemsRecordedToday.
  ///
  /// In en, this message translates to:
  /// **'No problems recorded today.'**
  String get emberDailyReportPageNoProblemsRecordedToday;

  /// No description provided for @emberDailyReportPageShareReport.
  ///
  /// In en, this message translates to:
  /// **'Share report'**
  String get emberDailyReportPageShareReport;

  /// No description provided for @emberDailyReportPageEmberDailyProblemReport.
  ///
  /// In en, this message translates to:
  /// **'Ember daily problem report'**
  String get emberDailyReportPageEmberDailyProblemReport;

  /// No description provided for @emberDailyReportPageChasingAProblemRight.
  ///
  /// In en, this message translates to:
  /// **'Chasing a problem right now? Collect detailed logs for 10 minutes: the core log level goes to debug (from the next connect) while the journal records, then send the report above.'**
  String get emberDailyReportPageChasingAProblemRight;

  /// No description provided for @emberDailyReportPageCollectDetailedLogsFor.
  ///
  /// In en, this message translates to:
  /// **'Collect detailed logs for 10 minutes'**
  String get emberDailyReportPageCollectDetailedLogsFor;

  /// No description provided for @emberDailyReportPageDetailedLoggingOnLeft.
  ///
  /// In en, this message translates to:
  /// **'Detailed logging on — {mmss} left. Reproduce the problem now; its events land in the report.'**
  String emberDailyReportPageDetailedLoggingOnLeft(String mmss);

  /// No description provided for @emberDailyReportPageSendReportNow.
  ///
  /// In en, this message translates to:
  /// **'Send report now'**
  String get emberDailyReportPageSendReportNow;

  /// No description provided for @emberDiagnosticsQrDialogNoLocalNetworkAddress.
  ///
  /// In en, this message translates to:
  /// **'No local network address was found.'**
  String get emberDiagnosticsQrDialogNoLocalNetworkAddress;

  /// No description provided for @emberDiagnosticsQrDialogTheDiagnosticsServerCould.
  ///
  /// In en, this message translates to:
  /// **'The diagnostics server could not start.'**
  String get emberDiagnosticsQrDialogTheDiagnosticsServerCould;

  /// No description provided for @emberDiagnosticsQrDialogPullDiagnostics.
  ///
  /// In en, this message translates to:
  /// **'Pull diagnostics'**
  String get emberDiagnosticsQrDialogPullDiagnostics;

  /// No description provided for @emberDiagnosticsQrDialogScanThisCodeFrom.
  ///
  /// In en, this message translates to:
  /// **'Scan this code from another device on the same network to pull the problem report. The report includes your profile names and failure reasons (never raw logs, addresses or passwords), and it is shared over the local network in clear text while this dialog is open — for at most 4 downloads or 10 minutes.'**
  String get emberDiagnosticsQrDialogScanThisCodeFrom;

  /// No description provided for @emberDiagnosticsQrDialogClose.
  ///
  /// In en, this message translates to:
  /// **'Close'**
  String get emberDiagnosticsQrDialogClose;

  /// No description provided for @emberEffectiveJsonPageWhatTheCoreActually.
  ///
  /// In en, this message translates to:
  /// **'What the core actually runs for this profile, diffed against what is stored.'**
  String get emberEffectiveJsonPageWhatTheCoreActually;

  /// No description provided for @emberEffectiveJsonPageChangesNone.
  ///
  /// In en, this message translates to:
  /// **'Changes: none'**
  String get emberEffectiveJsonPageChangesNone;

  /// No description provided for @emberEffectiveJsonPageChanges.
  ///
  /// In en, this message translates to:
  /// **'Changes ({length})'**
  String emberEffectiveJsonPageChanges(String length);

  /// No description provided for @emberEffectiveJsonPageTheEffectiveConfigMatches.
  ///
  /// In en, this message translates to:
  /// **'The effective config matches the stored JSON field for field.'**
  String get emberEffectiveJsonPageTheEffectiveConfigMatches;

  /// No description provided for @emberEffectiveJsonPageEffectiveConfig.
  ///
  /// In en, this message translates to:
  /// **'Effective config'**
  String get emberEffectiveJsonPageEffectiveConfig;

  /// No description provided for @emberEffectiveJsonPageStoredProfileJson.
  ///
  /// In en, this message translates to:
  /// **'Stored profile JSON'**
  String get emberEffectiveJsonPageStoredProfileJson;

  /// No description provided for @emberEffectiveJsonPageFrom.
  ///
  /// In en, this message translates to:
  /// **'from: {summarizeChangeValue}'**
  String emberEffectiveJsonPageFrom(String summarizeChangeValue);

  /// No description provided for @emberEffectiveJsonPageTo.
  ///
  /// In en, this message translates to:
  /// **'to: {summarizeChangeValue}'**
  String emberEffectiveJsonPageTo(String summarizeChangeValue);

  /// No description provided for @emberEffectiveJsonPageReason.
  ///
  /// In en, this message translates to:
  /// **'reason: {reason}'**
  String emberEffectiveJsonPageReason(String reason);

  /// No description provided for @emberAccountsAccountsAreSavedBut.
  ///
  /// In en, this message translates to:
  /// **'Accounts are saved, but all are turned off'**
  String get emberAccountsAccountsAreSavedBut;

  /// No description provided for @emberAccountsTheMozillaCoreIs.
  ///
  /// In en, this message translates to:
  /// **'The Mozilla core is not ready yet — try again in a moment.'**
  String get emberAccountsTheMozillaCoreIs;

  /// No description provided for @emberAccountsTurnedOff.
  ///
  /// In en, this message translates to:
  /// **'Turned off'**
  String get emberAccountsTurnedOff;

  /// No description provided for @emberAccountsRemoveTheAccountSigns.
  ///
  /// In en, this message translates to:
  /// **'Remove {email}? The account signs out on this device.'**
  String emberAccountsRemoveTheAccountSigns(String email);

  /// No description provided for @emberAccountsTurnOff.
  ///
  /// In en, this message translates to:
  /// **'Turn off'**
  String get emberAccountsTurnOff;

  /// No description provided for @emberAccountsTurnOn.
  ///
  /// In en, this message translates to:
  /// **'Turn on'**
  String get emberAccountsTurnOn;

  /// No description provided for @emberAccountsQuotaNotReadYet.
  ///
  /// In en, this message translates to:
  /// **'Quota not read yet — refresh it from the ⋯ menu.'**
  String get emberAccountsQuotaNotReadYet;

  /// No description provided for @emberAccountsUnlimitedPlan.
  ///
  /// In en, this message translates to:
  /// **'Unlimited plan'**
  String get emberAccountsUnlimitedPlan;

  /// No description provided for @emberAccountsOfUsed.
  ///
  /// In en, this message translates to:
  /// **'{fmtGigabytes} of {fmtGigabytes2} used{value}'**
  String emberAccountsOfUsed(
    String fmtGigabytes,
    String fmtGigabytes2,
    String value,
  );

  /// No description provided for @emberAccountsARefreshOfThis.
  ///
  /// In en, this message translates to:
  /// **'A refresh of this subscription can bring removed configs back.'**
  String get emberAccountsARefreshOfThis;

  /// No description provided for @emberAccountsRemovedConfig.
  ///
  /// In en, this message translates to:
  /// **'Removed {latDigits} config{value}'**
  String emberAccountsRemovedConfig(String latDigits, String value);

  /// No description provided for @emberAccountsDeleteAndRemoveIts.
  ///
  /// In en, this message translates to:
  /// **'Delete \"{name}\" and remove its configs? This cannot be undone.'**
  String emberAccountsDeleteAndRemoveIts(String name);

  /// No description provided for @emberAccountsSubscriptionUrlCopied.
  ///
  /// In en, this message translates to:
  /// **'Subscription URL copied'**
  String get emberAccountsSubscriptionUrlCopied;

  /// No description provided for @emberAccountsThisGroupHasNo.
  ///
  /// In en, this message translates to:
  /// **'This group has no configs to export'**
  String get emberAccountsThisGroupHasNo;

  /// No description provided for @emberAccountsExportedToTheClipboard.
  ///
  /// In en, this message translates to:
  /// **'Exported {latDigits} {value} to the clipboard'**
  String emberAccountsExportedToTheClipboard(String latDigits, String value);

  /// No description provided for @emberAccountsAllSubscriptionsUpdated.
  ///
  /// In en, this message translates to:
  /// **'All {latDigits} subscriptions updated'**
  String emberAccountsAllSubscriptionsUpdated(String latDigits);

  /// No description provided for @emberAccountsUpdatedFailed.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} updated, {latDigits2} failed'**
  String emberAccountsUpdatedFailed(String latDigits, String latDigits2);

  /// No description provided for @emberAccountsAdd.
  ///
  /// In en, this message translates to:
  /// **'+ Add'**
  String get emberAccountsAdd;

  /// No description provided for @emberAccountsUpdatedJustNow.
  ///
  /// In en, this message translates to:
  /// **'Updated just now'**
  String get emberAccountsUpdatedJustNow;

  /// No description provided for @emberAccountsUpdatedMinAgo.
  ///
  /// In en, this message translates to:
  /// **'Updated {latDigits} min ago'**
  String emberAccountsUpdatedMinAgo(String latDigits);

  /// No description provided for @emberAccountsUpdatedHAgo.
  ///
  /// In en, this message translates to:
  /// **'Updated {latDigits} h ago'**
  String emberAccountsUpdatedHAgo(String latDigits);

  /// No description provided for @emberAccountsUpdatedDAgo.
  ///
  /// In en, this message translates to:
  /// **'Updated {latDigits} d ago'**
  String emberAccountsUpdatedDAgo(String latDigits);

  /// No description provided for @emberAccountsNodes.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} nodes'**
  String emberAccountsNodes(String latDigits);

  /// No description provided for @emberAccountsKeepOnlyTheFastestu2026.
  ///
  /// In en, this message translates to:
  /// **'Keep only the fastest…'**
  String get emberAccountsKeepOnlyTheFastestu2026;

  /// No description provided for @emberAccountsShareAsQrCode.
  ///
  /// In en, this message translates to:
  /// **'Share as QR code'**
  String get emberAccountsShareAsQrCode;

  /// No description provided for @emberAccountsEditSubscriptionu2026.
  ///
  /// In en, this message translates to:
  /// **'Edit subscription…'**
  String get emberAccountsEditSubscriptionu2026;

  /// No description provided for @emberAccountsCopySubscriptionUrl.
  ///
  /// In en, this message translates to:
  /// **'Copy subscription URL'**
  String get emberAccountsCopySubscriptionUrl;

  /// No description provided for @emberAccountsExportThisGroup.
  ///
  /// In en, this message translates to:
  /// **'Export this group…'**
  String get emberAccountsExportThisGroup;

  /// No description provided for @emberAccountsNoWorkingNodesEvery.
  ///
  /// In en, this message translates to:
  /// **'No working nodes — every tested config failed'**
  String get emberAccountsNoWorkingNodesEvery;

  /// No description provided for @emberAccountsOfTestedNodesWorking.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} of {latDigits2} tested nodes working'**
  String emberAccountsOfTestedNodesWorking(String latDigits, String latDigits2);

  /// No description provided for @emberAccountsExpiresToday.
  ///
  /// In en, this message translates to:
  /// **'Expires today'**
  String get emberAccountsExpiresToday;

  /// No description provided for @emberAccountsOfUsedLeft.
  ///
  /// In en, this message translates to:
  /// **'{fmtBytes} of {fmtBytes2} used · {fmtBytes3} left{value}'**
  String emberAccountsOfUsedLeft(
    String fmtBytes,
    String fmtBytes2,
    String fmtBytes3,
    String value,
  );

  /// No description provided for @emberAccountsRunningLowRenewOr.
  ///
  /// In en, this message translates to:
  /// **'Running low — renew or switch before it runs out.'**
  String get emberAccountsRunningLowRenewOr;

  /// No description provided for @emberAccountsExpires.
  ///
  /// In en, this message translates to:
  /// **'Expires {value}'**
  String emberAccountsExpires(String value);

  /// No description provided for @emberAccountsUpdate.
  ///
  /// In en, this message translates to:
  /// **'Update'**
  String get emberAccountsUpdate;

  /// No description provided for @emberAccountsPrune.
  ///
  /// In en, this message translates to:
  /// **'Prune'**
  String get emberAccountsPrune;

  /// No description provided for @emberAccountsBalancer.
  ///
  /// In en, this message translates to:
  /// **'Balancer'**
  String get emberAccountsBalancer;

  /// No description provided for @emberAccountsThisSubscriptionAddressUses.
  ///
  /// In en, this message translates to:
  /// **'This subscription address uses plain http, not https. The address itself is a private key, and anyone on the network path — including the carrier — could read it and the configs it returns, or replace them. Add it only if you trust the network you are on.'**
  String get emberAccountsThisSubscriptionAddressUses;

  /// No description provided for @emberAccountsEditSubscription.
  ///
  /// In en, this message translates to:
  /// **'Edit subscription'**
  String get emberAccountsEditSubscription;

  /// No description provided for @emberAccountsAdvancedU25b4.
  ///
  /// In en, this message translates to:
  /// **'Advanced ▴'**
  String get emberAccountsAdvancedU25b4;

  /// No description provided for @emberAccountsAdvancedU25be.
  ///
  /// In en, this message translates to:
  /// **'Advanced ▾'**
  String get emberAccountsAdvancedU25be;

  /// No description provided for @emberAccountsDeviceIdHwidOnly.
  ///
  /// In en, this message translates to:
  /// **'Device ID (HWID) — only if the panel asks for one'**
  String get emberAccountsDeviceIdHwidOnly;

  /// No description provided for @emberAccountsFallbackUrlTriedWhen.
  ///
  /// In en, this message translates to:
  /// **'Fallback URL — tried when the main one fails'**
  String get emberAccountsFallbackUrlTriedWhen;

  /// No description provided for @emberAccountsExtraHeadersOnePer.
  ///
  /// In en, this message translates to:
  /// **'Extra headers — one per line, Name: value'**
  String get emberAccountsExtraHeadersOnePer;

  /// No description provided for @emberAccountsCertificatePinSha256.
  ///
  /// In en, this message translates to:
  /// **'Certificate pin (SHA-256) — optional'**
  String get emberAccountsCertificatePinSha256;

  /// No description provided for @emberAccountsProviderDnsForThis.
  ///
  /// In en, this message translates to:
  /// **'Provider DNS — for this subscription\'s server names (optional)'**
  String get emberAccountsProviderDnsForThis;

  /// No description provided for @emberAccountsCertificateSha256.
  ///
  /// In en, this message translates to:
  /// **'Certificate SHA-256: {offeredPin}'**
  String emberAccountsCertificateSha256(String offeredPin);

  /// No description provided for @emberAccountsTrustThisCertificateAnd.
  ///
  /// In en, this message translates to:
  /// **'Trust this certificate and retry'**
  String get emberAccountsTrustThisCertificateAnd;

  /// No description provided for @emberAccountsSubscriptionUpdated.
  ///
  /// In en, this message translates to:
  /// **'Subscription updated'**
  String get emberAccountsSubscriptionUpdated;

  /// No description provided for @emberAccountsFreeVerifiedPoolsV2go.
  ///
  /// In en, this message translates to:
  /// **'Free verified pools (v2go)'**
  String get emberAccountsFreeVerifiedPoolsV2go;

  /// No description provided for @emberAccountsPublicConfigsTheV2go.
  ///
  /// In en, this message translates to:
  /// **'Public configs the v2go project live-tests every hour and republishes only while they carry traffic. The servers belong to unknown third parties — fine for getting online, never for anything private. Tap one to fill the form; nothing is added until you confirm.'**
  String get emberAccountsPublicConfigsTheV2go;

  /// No description provided for @emberAccountsV2goU2014.
  ///
  /// In en, this message translates to:
  /// **'v2go — '**
  String get emberAccountsV2goU2014;

  /// No description provided for @emberAccountsSaveChanges.
  ///
  /// In en, this message translates to:
  /// **'Save changes'**
  String get emberAccountsSaveChanges;

  /// No description provided for @emberAccountsEnterTheSubscriptionUrl.
  ///
  /// In en, this message translates to:
  /// **'Enter the subscription URL first.'**
  String get emberAccountsEnterTheSubscriptionUrl;

  /// No description provided for @emberLogsPageLogs.
  ///
  /// In en, this message translates to:
  /// **'Logs'**
  String get emberLogsPageLogs;

  /// No description provided for @emberLogsPageV2rayWireguard.
  ///
  /// In en, this message translates to:
  /// **'V2Ray & WireGuard'**
  String get emberLogsPageV2rayWireguard;

  /// No description provided for @emberLogsPageCoreLogTunnelLog.
  ///
  /// In en, this message translates to:
  /// **'Core log, tunnel log and the native crash record'**
  String get emberLogsPageCoreLogTunnelLog;

  /// No description provided for @emberLogsPageSessionLogAndConnection.
  ///
  /// In en, this message translates to:
  /// **'Session log and connection trail'**
  String get emberLogsPageSessionLogAndConnection;

  /// No description provided for @emberLogsPageCoreLog.
  ///
  /// In en, this message translates to:
  /// **'Core log'**
  String get emberLogsPageCoreLog;

  /// No description provided for @emberLogsPageDiagnosticsPull.
  ///
  /// In en, this message translates to:
  /// **'Diagnostics pull'**
  String get emberLogsPageDiagnosticsPull;

  /// No description provided for @emberLogsPagePullDiagnosticsByQr.
  ///
  /// In en, this message translates to:
  /// **'Pull diagnostics by QR code'**
  String get emberLogsPagePullDiagnosticsByQr;

  /// No description provided for @emberLogsPageServeTheProblemReport.
  ///
  /// In en, this message translates to:
  /// **'Serve the problem report on this network behind a one-time code — no raw logs'**
  String get emberLogsPageServeTheProblemReport;

  /// No description provided for @emberLogsPageIfTheAppOr.
  ///
  /// In en, this message translates to:
  /// **'If the app or an engine misbehaves, the V2Ray & WireGuard log is the first place to look — it ends with the native crash record whenever one was written.'**
  String get emberLogsPageIfTheAppOr;

  /// No description provided for @emberSyncPsiphonSettings.
  ///
  /// In en, this message translates to:
  /// **'Psiphon settings'**
  String get emberSyncPsiphonSettings;

  /// No description provided for @emberSyncTheSyncResponseIs.
  ///
  /// In en, this message translates to:
  /// **'The sync response is too large to accept safely.'**
  String get emberSyncTheSyncResponseIs;

  /// No description provided for @emberSyncGithubRejectedTheToken.
  ///
  /// In en, this message translates to:
  /// **'GitHub rejected the token. Check it is a personal access token with the \"gist\" scope.'**
  String get emberSyncGithubRejectedTheToken;

  /// No description provided for @emberSyncTheSyncGistWas.
  ///
  /// In en, this message translates to:
  /// **'The sync gist was not found. Push from the device that has your configs first.'**
  String get emberSyncTheSyncGistWas;

  /// No description provided for @emberSyncGithubAnsweredWithAn.
  ///
  /// In en, this message translates to:
  /// **'GitHub answered with an error ({status}).'**
  String emberSyncGithubAnsweredWithAn(String status);

  /// No description provided for @emberSyncPasteAGithubToken.
  ///
  /// In en, this message translates to:
  /// **'Paste a GitHub token first.'**
  String get emberSyncPasteAGithubToken;

  /// No description provided for @emberSyncRalysndEmberEncryptedConfig.
  ///
  /// In en, this message translates to:
  /// **'Ralysnd Ember — encrypted config sync'**
  String get emberSyncRalysndEmberEncryptedConfig;

  /// No description provided for @emberSyncCouldNotReachGithub.
  ///
  /// In en, this message translates to:
  /// **'Could not reach GitHub. Check the connection and try again.'**
  String get emberSyncCouldNotReachGithub;

  /// No description provided for @emberSyncNoSyncGistIs.
  ///
  /// In en, this message translates to:
  /// **'No sync gist is set on this device yet. Push from another device first, or paste its gist id below.'**
  String get emberSyncNoSyncGistIs;

  /// No description provided for @emberSyncTheGistHoldsNo.
  ///
  /// In en, this message translates to:
  /// **'The gist holds no Ember backup file.'**
  String get emberSyncTheGistHoldsNo;

  /// No description provided for @emberSyncTheBackupCouldNot.
  ///
  /// In en, this message translates to:
  /// **'The backup could not be opened — the sync password is wrong, or the file is damaged.'**
  String get emberSyncTheBackupCouldNot;

  /// No description provided for @emberSyncSomethingWentWrongTry.
  ///
  /// In en, this message translates to:
  /// **'Something went wrong. Try again.'**
  String get emberSyncSomethingWentWrongTry;

  /// No description provided for @emberSyncYourConfigsSubscriptionsAnd.
  ///
  /// In en, this message translates to:
  /// **'Your configs, subscriptions and V2Ray settings, encrypted with a password only you know, stored in a secret gist in your own GitHub account. Push from one device, pull on another. The password is never stored; the token is kept in this device\'s secure keystore vault (build 2116) and sent only to api.github.com.'**
  String get emberSyncYourConfigsSubscriptionsAnd;

  /// No description provided for @emberSyncOpenvpnProfilesPsiphonSettings.
  ///
  /// In en, this message translates to:
  /// **'OpenVPN profiles, Psiphon settings and WARP/MASQUE options travel too. What never travels: OpenVPN usernames and passwords (they stay in each device\'s own vault), your Mozilla account, pass and core settings, Aether identity and scan results, the Lantern server list, the selected OpenVPN profile, traffic history, the battery log and the GitHub token.'**
  String get emberSyncOpenvpnProfilesPsiphonSettings;

  /// No description provided for @emberSyncGithubTokenGistScope.
  ///
  /// In en, this message translates to:
  /// **'GitHub token (gist scope)'**
  String get emberSyncGithubTokenGistScope;

  /// No description provided for @emberSyncTheSecureVaultRefused.
  ///
  /// In en, this message translates to:
  /// **'The secure vault refused this token — it is not saved and will be gone at the next launch. Paste it again.'**
  String get emberSyncTheSecureVaultRefused;

  /// No description provided for @emberSyncGistIdSetBy.
  ///
  /// In en, this message translates to:
  /// **'Gist id (set by the first push)'**
  String get emberSyncGistIdSetBy;

  /// No description provided for @emberSyncPasteAGistId.
  ///
  /// In en, this message translates to:
  /// **'Paste a gist id to pull from it'**
  String get emberSyncPasteAGistId;

  /// No description provided for @emberSyncSyncPassword.
  ///
  /// In en, this message translates to:
  /// **'Sync password'**
  String get emberSyncSyncPassword;

  /// No description provided for @emberSyncTheSamePasswordOn.
  ///
  /// In en, this message translates to:
  /// **'The same password on every device'**
  String get emberSyncTheSamePasswordOn;

  /// No description provided for @emberSyncPushToGithub.
  ///
  /// In en, this message translates to:
  /// **'Push to GitHub'**
  String get emberSyncPushToGithub;

  /// No description provided for @emberSyncEnterASyncPassword.
  ///
  /// In en, this message translates to:
  /// **'Enter a sync password first.'**
  String get emberSyncEnterASyncPassword;

  /// No description provided for @emberSyncTheSavedDataCould.
  ///
  /// In en, this message translates to:
  /// **'The saved data could not be read, so nothing was pushed.'**
  String get emberSyncTheSavedDataCould;

  /// No description provided for @emberSyncPushedYourOtherDevices.
  ///
  /// In en, this message translates to:
  /// **'Pushed. Your other devices can pull now.'**
  String get emberSyncPushedYourOtherDevices;

  /// No description provided for @emberSyncPullFromGithub.
  ///
  /// In en, this message translates to:
  /// **'Pull from GitHub'**
  String get emberSyncPullFromGithub;

  /// No description provided for @emberSyncReplaceThisDeviceS.
  ///
  /// In en, this message translates to:
  /// **'Replace this device\'s configs?'**
  String get emberSyncReplaceThisDeviceS;

  /// No description provided for @emberSyncPullingReplacesTheConfigs.
  ///
  /// In en, this message translates to:
  /// **'Pulling replaces the configs, subscriptions and V2Ray settings on this device with the synced copy.'**
  String get emberSyncPullingReplacesTheConfigs;

  /// No description provided for @emberSyncPulledAndRestored.
  ///
  /// In en, this message translates to:
  /// **'Pulled and restored.'**
  String get emberSyncPulledAndRestored;

  /// No description provided for @emberSyncPulledAndRestoredBut.
  ///
  /// In en, this message translates to:
  /// **'Pulled and restored — but these sections could not be applied: {value}.'**
  String emberSyncPulledAndRestoredBut(String value);

  /// No description provided for @emberSyncTheSyncedFileIs.
  ///
  /// In en, this message translates to:
  /// **'The synced file is not a backup this build can read.'**
  String get emberSyncTheSyncedFileIs;

  /// No description provided for @emberSyncLastSync.
  ///
  /// In en, this message translates to:
  /// **'Last sync: {_syncStamp}'**
  String emberSyncLastSync(String _syncStamp);

  /// No description provided for @emberUpdaterBuild.
  ///
  /// In en, this message translates to:
  /// **'Build {build}'**
  String emberUpdaterBuild(String build);

  /// No description provided for @emberUpdaterRelease.
  ///
  /// In en, this message translates to:
  /// **'Release {tag}'**
  String emberUpdaterRelease(String tag);

  /// No description provided for @emberUpdaterNotFound.
  ///
  /// In en, this message translates to:
  /// **'Not Found'**
  String get emberUpdaterNotFound;

  /// No description provided for @emberUpdaterNoUpdateInformationCame.
  ///
  /// In en, this message translates to:
  /// **'No update information came back from GitHub. Try again later.'**
  String get emberUpdaterNoUpdateInformationCame;

  /// No description provided for @emberUpdaterThisAppSOwn.
  ///
  /// In en, this message translates to:
  /// **'This app\'s own build number could not be read, so the check cannot say whether an update exists.'**
  String get emberUpdaterThisAppSOwn;

  /// No description provided for @emberUpdaterCouldNotReachGithub.
  ///
  /// In en, this message translates to:
  /// **'Could not reach GitHub. Check your connection and try again.'**
  String get emberUpdaterCouldNotReachGithub;

  /// No description provided for @emberUpdaterGithubTookTooLong.
  ///
  /// In en, this message translates to:
  /// **'GitHub took too long to answer. Try again.'**
  String get emberUpdaterGithubTookTooLong;

  /// No description provided for @emberUpdaterTheUpdateCheckFailed.
  ///
  /// In en, this message translates to:
  /// **'The update check failed. Try again.'**
  String get emberUpdaterTheUpdateCheckFailed;

  /// No description provided for @emberUpdaterFeedAnsweredWithAn.
  ///
  /// In en, this message translates to:
  /// **'feed answered with an error'**
  String get emberUpdaterFeedAnsweredWithAn;

  /// No description provided for @emberUpdaterFeedResponseTooLarge.
  ///
  /// In en, this message translates to:
  /// **'feed response too large'**
  String get emberUpdaterFeedResponseTooLarge;

  /// No description provided for @emberUpdaterTheDownloadAddressWas.
  ///
  /// In en, this message translates to:
  /// **'the download address was refused'**
  String get emberUpdaterTheDownloadAddressWas;

  /// No description provided for @emberUpdaterDownloadAnsweredWithAn.
  ///
  /// In en, this message translates to:
  /// **'download answered with an error'**
  String get emberUpdaterDownloadAnsweredWithAn;

  /// No description provided for @emberUpdaterTheUpdateSDownload.
  ///
  /// In en, this message translates to:
  /// **'The update\'s download address was not a GitHub address, so it was refused.'**
  String get emberUpdaterTheUpdateSDownload;

  /// No description provided for @emberUpdaterTheDownloadGrewPast.
  ///
  /// In en, this message translates to:
  /// **'The download grew past the release\'s size and was discarded.'**
  String get emberUpdaterTheDownloadGrewPast;

  /// No description provided for @emberUpdaterTheDownloadWasIncomplete.
  ///
  /// In en, this message translates to:
  /// **'The download was incomplete — the part already fetched is kept, and Download will resume it.'**
  String get emberUpdaterTheDownloadWasIncomplete;

  /// No description provided for @emberUpdaterTheDownloadedUpdateDid.
  ///
  /// In en, this message translates to:
  /// **'The downloaded update did not match the checksum the feed published for it, so it was discarded. Try again.'**
  String get emberUpdaterTheDownloadedUpdateDid;

  /// No description provided for @emberUpdaterTheDownloadedUpdateWas.
  ///
  /// In en, this message translates to:
  /// **'The downloaded update was not signed with this app\'s release key, so it was discarded. It did not come from this app\'s releases.'**
  String get emberUpdaterTheDownloadedUpdateWas;

  /// No description provided for @emberUpdaterTheDownloadWasInterrupted.
  ///
  /// In en, this message translates to:
  /// **'The download was interrupted. Check your connection and try again — the part already fetched is kept, and Download will resume it.'**
  String get emberUpdaterTheDownloadWasInterrupted;

  /// No description provided for @emberUpdaterTheDownloadStalledAnd.
  ///
  /// In en, this message translates to:
  /// **'The download stalled and was stopped. The part already fetched is kept, and Download will resume it.'**
  String get emberUpdaterTheDownloadStalledAnd;

  /// No description provided for @emberUpdaterTheDownloadFailedThe.
  ///
  /// In en, this message translates to:
  /// **'The download failed. The part already fetched is kept, and Download will resume it.'**
  String get emberUpdaterTheDownloadFailedThe;

  /// No description provided for @emberUpdaterTheDownloadedFileNo.
  ///
  /// In en, this message translates to:
  /// **'The downloaded file no longer matches the checksum the feed published for it, so it was discarded instead of installed. Download it again.'**
  String get emberUpdaterTheDownloadedFileNo;

  /// No description provided for @emberUpdaterAndroidCouldNotOpen.
  ///
  /// In en, this message translates to:
  /// **'Android could not open the installer. The downloaded file is kept — try again.'**
  String get emberUpdaterAndroidCouldNotOpen;

  /// No description provided for @emberEmergencyTryAV2rayConfig.
  ///
  /// In en, this message translates to:
  /// **'Try a V2Ray config'**
  String get emberEmergencyTryAV2rayConfig;

  /// No description provided for @emberSmartGroupsPageProtocolIs.
  ///
  /// In en, this message translates to:
  /// **'Protocol is'**
  String get emberSmartGroupsPageProtocolIs;

  /// No description provided for @emberSmartGroupsPageNameContains.
  ///
  /// In en, this message translates to:
  /// **'Name contains'**
  String get emberSmartGroupsPageNameContains;

  /// No description provided for @emberSmartGroupsPageServerContains.
  ///
  /// In en, this message translates to:
  /// **'Server contains'**
  String get emberSmartGroupsPageServerContains;

  /// No description provided for @emberSmartGroupsPageSubscriptionNameContains.
  ///
  /// In en, this message translates to:
  /// **'Subscription name contains'**
  String get emberSmartGroupsPageSubscriptionNameContains;

  /// No description provided for @emberSmartGroupsPageLatencyAtMostMs.
  ///
  /// In en, this message translates to:
  /// **'Latency at most (ms)'**
  String get emberSmartGroupsPageLatencyAtMostMs;

  /// No description provided for @emberAutomationVerdictPresent.
  ///
  /// In en, this message translates to:
  /// **'Present'**
  String get emberAutomationVerdictPresent;

  /// No description provided for @emberAutomationVerdictAbsent.
  ///
  /// In en, this message translates to:
  /// **'Absent'**
  String get emberAutomationVerdictAbsent;

  /// No description provided for @emberAutomationVerdictDifferent.
  ///
  /// In en, this message translates to:
  /// **'Different'**
  String get emberAutomationVerdictDifferent;

  /// No description provided for @emberDpiLabPageIntroShort.
  ///
  /// In en, this message translates to:
  /// **'On a filtered network, the TLS handshake shape decides whether a config connects. The Lab tests your ticked strategies with quick probes; only the real check confirms one.'**
  String get emberDpiLabPageIntroShort;

  /// No description provided for @emberDpiLabPageIntroFull.
  ///
  /// In en, this message translates to:
  /// **'On a filtered network, a config\'s TLS handshake shape can decide whether it connects. The Lab tests the strategies you tick with quick probes on this network — none of the ticked ones skipped, even after one works — and a strategy is confirmed only by the real check: YouTube loading through the tunnel. Any that answered can be remembered for this network. Without TLS, only Stock, TCP noise and the Zapret engine\'s byte-level modes apply.'**
  String get emberDpiLabPageIntroFull;

  /// No description provided for @emberDpiLabPageSeeDiagnostics.
  ///
  /// In en, this message translates to:
  /// **'see Diagnostics'**
  String get emberDpiLabPageSeeDiagnostics;

  /// No description provided for @emberDpiLabPageWithExit.
  ///
  /// In en, this message translates to:
  /// **' with exit {country}'**
  String emberDpiLabPageWithExit(String country);

  /// No description provided for @emberDpiLabPageCandidateLine.
  ///
  /// In en, this message translates to:
  /// **'{label} · {ms} ms · through {profile} · {age}'**
  String emberDpiLabPageCandidateLine(
    String label,
    String ms,
    String profile,
    String age,
  );

  /// No description provided for @emberDpiLabPageUpdatedSuffix.
  ///
  /// In en, this message translates to:
  /// **' · updated {age}'**
  String emberDpiLabPageUpdatedSuffix(String age);

  /// No description provided for @emberDpiLabPageExitSuffix.
  ///
  /// In en, this message translates to:
  /// **' · exit {country}'**
  String emberDpiLabPageExitSuffix(String country);

  /// No description provided for @emberSenpaiPageFailedRealCheckSuffix.
  ///
  /// In en, this message translates to:
  /// **', {count} failed the real check'**
  String emberSenpaiPageFailedRealCheckSuffix(String count);

  /// No description provided for @emberSenpaiPageUncheckedSuffix.
  ///
  /// In en, this message translates to:
  /// **', {count} could not be checked'**
  String emberSenpaiPageUncheckedSuffix(String count);

  /// No description provided for @emberSenpaiPageResumableSuffix.
  ///
  /// In en, this message translates to:
  /// **' · resumable'**
  String get emberSenpaiPageResumableSuffix;

  /// No description provided for @emberSenpaiPageStoppedByYouSuffix.
  ///
  /// In en, this message translates to:
  /// **' · stopped by you'**
  String get emberSenpaiPageStoppedByYouSuffix;

  /// No description provided for @emberSenpaiPageColoSuffix.
  ///
  /// In en, this message translates to:
  /// **' · {colo}'**
  String emberSenpaiPageColoSuffix(String colo);

  /// No description provided for @emberSenpaiPageSpeedSuffix.
  ///
  /// In en, this message translates to:
  /// **' · {mbps} Mbit/s'**
  String emberSenpaiPageSpeedSuffix(String mbps);

  /// No description provided for @emberSenpaiPageSpeedFailedSuffix.
  ///
  /// In en, this message translates to:
  /// **' · speed failed'**
  String get emberSenpaiPageSpeedFailedSuffix;

  /// No description provided for @emberSenpaiPageRowLine.
  ///
  /// In en, this message translates to:
  /// **'{ms} ms{colo}{speed}'**
  String emberSenpaiPageRowLine(String ms, String colo, String speed);

  /// No description provided for @emberCfScannerPageProbedLine.
  ///
  /// In en, this message translates to:
  /// **'{done}/{total} probed · {found} answering'**
  String emberCfScannerPageProbedLine(String done, String total, String found);

  /// No description provided for @emberAccountsAccountLabel.
  ///
  /// In en, this message translates to:
  /// **'ACCOUNT'**
  String get emberAccountsAccountLabel;

  /// No description provided for @emberAccountsManageLabel.
  ///
  /// In en, this message translates to:
  /// **'MANAGE'**
  String get emberAccountsManageLabel;

  /// No description provided for @emberAccountsStatusLabel.
  ///
  /// In en, this message translates to:
  /// **'STATUS'**
  String get emberAccountsStatusLabel;

  /// No description provided for @emberAccountsRemainingLabel.
  ///
  /// In en, this message translates to:
  /// **'REMAINING'**
  String get emberAccountsRemainingLabel;

  /// No description provided for @emberAccountsResetsSuffix.
  ///
  /// In en, this message translates to:
  /// **' · resets {date}'**
  String emberAccountsResetsSuffix(String date);

  /// No description provided for @emberAccountsExpiresSuffix.
  ///
  /// In en, this message translates to:
  /// **' · expires {date}'**
  String emberAccountsExpiresSuffix(String date);

  /// No description provided for @emberAetherPagesLocalProxySocks.
  ///
  /// In en, this message translates to:
  /// **'Local proxy  SOCKS 127.0.0.1:{port}'**
  String emberAetherPagesLocalProxySocks(String port);

  /// No description provided for @emberAetherPagesPinnedEndpointSuffix.
  ///
  /// In en, this message translates to:
  /// **'; a pinned endpoint ({peer}) overrides the scan'**
  String emberAetherPagesPinnedEndpointSuffix(String peer);

  /// No description provided for @emberAssistantPageNotMeasured.
  ///
  /// In en, this message translates to:
  /// **'not measured'**
  String get emberAssistantPageNotMeasured;

  /// No description provided for @emberAssistantPageActiveSuffix.
  ///
  /// In en, this message translates to:
  /// **' (active)'**
  String get emberAssistantPageActiveSuffix;

  /// No description provided for @emberBatteryReportAboutPlusPerHour.
  ///
  /// In en, this message translates to:
  /// **' · about +{value}% per hour'**
  String emberBatteryReportAboutPlusPerHour(String value);

  /// No description provided for @emberBatteryReportAboutPerHour.
  ///
  /// In en, this message translates to:
  /// **' · about {value}% per hour'**
  String emberBatteryReportAboutPerHour(String value);

  /// No description provided for @emberOlcrtcSettingsPageDnsHint.
  ///
  /// In en, this message translates to:
  /// **'e.g. 8.8.8.8:53 — used by the client itself'**
  String get emberOlcrtcSettingsPageDnsHint;

  /// No description provided for @emberPairingSkippedSuffix.
  ///
  /// In en, this message translates to:
  /// **' ({count} skipped)'**
  String emberPairingSkippedSuffix(String count);

  /// No description provided for @emberPairingSectionsNotApplied.
  ///
  /// In en, this message translates to:
  /// **' These sections could not be applied: {sections}.'**
  String emberPairingSectionsNotApplied(String sections);

  /// No description provided for @emberChainBuilderPageConfigGone.
  ///
  /// In en, this message translates to:
  /// **'(config gone)'**
  String get emberChainBuilderPageConfigGone;

  /// No description provided for @emberDnsttSettingsPageDelegatedHint.
  ///
  /// In en, this message translates to:
  /// **'e.g. t.example.com (delegated to your server)'**
  String get emberDnsttSettingsPageDelegatedHint;

  /// No description provided for @emberAboutPageGithub.
  ///
  /// In en, this message translates to:
  /// **'GitHub'**
  String get emberAboutPageGithub;

  /// No description provided for @emberAboutPageText.
  ///
  /// In en, this message translates to:
  /// **'{value}'**
  String emberAboutPageText(String value);

  /// No description provided for @emberAccountsPageText.
  ///
  /// In en, this message translates to:
  /// **'{position}'**
  String emberAccountsPageText(String position);

  /// No description provided for @emberAppText.
  ///
  /// In en, this message translates to:
  /// **'{needsAttention}'**
  String emberAppText(String needsAttention);

  /// No description provided for @emberBrowserSigninPageSignInWithMozilla.
  ///
  /// In en, this message translates to:
  /// **'Sign in with Mozilla'**
  String get emberBrowserSigninPageSignInWithMozilla;

  /// No description provided for @emberBrowserSigninPageTheSignInPage.
  ///
  /// In en, this message translates to:
  /// **'The sign-in page could not be loaded. Check the connection and try again.'**
  String get emberBrowserSigninPageTheSignInPage;

  /// No description provided for @emberBypassAppsPageNoAppsMatch.
  ///
  /// In en, this message translates to:
  /// **'No apps match “{q}”.'**
  String emberBypassAppsPageNoAppsMatch(String q);

  /// No description provided for @emberBypassAppsPageTheInstalledAppsCould.
  ///
  /// In en, this message translates to:
  /// **'The installed apps could not be loaded.'**
  String get emberBypassAppsPageTheInstalledAppsCould;

  /// No description provided for @emberConnectionsViewDownUp.
  ///
  /// In en, this message translates to:
  /// **'Down {formatBytes} · Up {formatBytes2}'**
  String emberConnectionsViewDownUp(String formatBytes, String formatBytes2);

  /// No description provided for @emberConnectionsViewS.
  ///
  /// In en, this message translates to:
  /// **'{inSeconds}s'**
  String emberConnectionsViewS(String inSeconds);

  /// No description provided for @emberConnectionsViewText.
  ///
  /// In en, this message translates to:
  /// **'{formatTime}:{value}'**
  String emberConnectionsViewText(String formatTime, String value);

  /// No description provided for @emberConnectionsViewText2.
  ///
  /// In en, this message translates to:
  /// **'{inHours}:{two}:{two2}'**
  String emberConnectionsViewText2(String inHours, String two, String two2);

  /// No description provided for @emberConnectionsViewText3.
  ///
  /// In en, this message translates to:
  /// **'{inMinutes}:{two}'**
  String emberConnectionsViewText3(String inMinutes, String two);

  /// No description provided for @emberFormatB.
  ///
  /// In en, this message translates to:
  /// **'{bytes} B'**
  String emberFormatB(String bytes);

  /// No description provided for @emberFormatDownUp.
  ///
  /// In en, this message translates to:
  /// **'Down {fmtBytes} · Up {fmtBytes2}'**
  String emberFormatDownUp(String fmtBytes, String fmtBytes2);

  /// No description provided for @emberFormatS.
  ///
  /// In en, this message translates to:
  /// **'{fmtBytes}/s'**
  String emberFormatS(String fmtBytes);

  /// No description provided for @emberFormatS2.
  ///
  /// In en, this message translates to:
  /// **'{value}/s'**
  String emberFormatS2(String value);

  /// No description provided for @emberFormatText.
  ///
  /// In en, this message translates to:
  /// **'{day} {value}'**
  String emberFormatText(String day, String value);

  /// No description provided for @emberFormatText2.
  ///
  /// In en, this message translates to:
  /// **'{two}:{two2}'**
  String emberFormatText2(String two, String two2);

  /// No description provided for @emberFormatText3.
  ///
  /// In en, this message translates to:
  /// **'{two}:{two2}:{two3}'**
  String emberFormatText3(String two, String two2, String two3);

  /// No description provided for @emberFormatText4.
  ///
  /// In en, this message translates to:
  /// **'{value} {formatTime}'**
  String emberFormatText4(String value, String formatTime);

  /// No description provided for @emberFormatText5.
  ///
  /// In en, this message translates to:
  /// **'{value} {value2}'**
  String emberFormatText5(String value, String value2);

  /// No description provided for @emberFormatText6.
  ///
  /// In en, this message translates to:
  /// **'{value}:{value2}'**
  String emberFormatText6(String value, String value2);

  /// No description provided for @emberFormatText7.
  ///
  /// In en, this message translates to:
  /// **'{year}/{month}/{day} {formatTime}'**
  String emberFormatText7(
    String year,
    String month,
    String day,
    String formatTime,
  );

  /// No description provided for @emberLogsPageClearTheLogLines.
  ///
  /// In en, this message translates to:
  /// **'Clear the log lines shown here?'**
  String get emberLogsPageClearTheLogLines;

  /// No description provided for @emberLogsPageDejavuSansMono.
  ///
  /// In en, this message translates to:
  /// **'DejaVu Sans Mono'**
  String get emberLogsPageDejavuSansMono;

  /// No description provided for @emberLogsPageNoLinesMatchThe.
  ///
  /// In en, this message translates to:
  /// **'No lines match the filter.'**
  String get emberLogsPageNoLinesMatchThe;

  /// No description provided for @emberLogsPageText.
  ///
  /// In en, this message translates to:
  /// **'{formatTime}:{value}  '**
  String emberLogsPageText(String formatTime, String value);

  /// No description provided for @emberLogsPageText2.
  ///
  /// In en, this message translates to:
  /// **'{time} {value} {message}'**
  String emberLogsPageText2(String time, String value, String message);

  /// No description provided for @emberLogsPageText3.
  ///
  /// In en, this message translates to:
  /// **'{value}  '**
  String emberLogsPageText3(String value);

  /// No description provided for @emberOverviewPageText2.
  ///
  /// In en, this message translates to:
  /// **'{modeProxyOnly} {ltr}'**
  String emberOverviewPageText2(String modeProxyOnly, String ltr);

  /// No description provided for @emberOverviewPageText3.
  ///
  /// In en, this message translates to:
  /// **'{proxyServiceActive} · {listen}'**
  String emberOverviewPageText3(String proxyServiceActive, String listen);

  /// No description provided for @emberOverviewPageText4.
  ///
  /// In en, this message translates to:
  /// **'{publicIp} {ltr}'**
  String emberOverviewPageText4(String publicIp, String ltr);

  /// No description provided for @emberOverviewPageText5.
  ///
  /// In en, this message translates to:
  /// **'{realDelay} · {testConnection}'**
  String emberOverviewPageText5(String realDelay, String testConnection);

  /// No description provided for @emberOverviewPageText6.
  ///
  /// In en, this message translates to:
  /// **'{value}%'**
  String emberOverviewPageText6(String value);

  /// No description provided for @emberProfileCountryHongKong.
  ///
  /// In en, this message translates to:
  /// **'Hong Kong'**
  String get emberProfileCountryHongKong;

  /// No description provided for @emberProfileCountryNewZealand.
  ///
  /// In en, this message translates to:
  /// **'New Zealand'**
  String get emberProfileCountryNewZealand;

  /// No description provided for @emberProfileCountrySaudiArabia.
  ///
  /// In en, this message translates to:
  /// **'Saudi Arabia'**
  String get emberProfileCountrySaudiArabia;

  /// No description provided for @emberProfileCountrySouthAfrica.
  ///
  /// In en, this message translates to:
  /// **'South Africa'**
  String get emberProfileCountrySouthAfrica;

  /// No description provided for @emberProfileCountrySouthKorea.
  ///
  /// In en, this message translates to:
  /// **'South Korea'**
  String get emberProfileCountrySouthKorea;

  /// No description provided for @emberProfileCountrySriLanka.
  ///
  /// In en, this message translates to:
  /// **'Sri Lanka'**
  String get emberProfileCountrySriLanka;

  /// No description provided for @emberProfileCountryUnitedKingdom.
  ///
  /// In en, this message translates to:
  /// **'United Kingdom'**
  String get emberProfileCountryUnitedKingdom;

  /// No description provided for @emberProfileCountryUnitedStates.
  ///
  /// In en, this message translates to:
  /// **'United States'**
  String get emberProfileCountryUnitedStates;

  /// No description provided for @emberQuickPresetsNoConfigYetRun.
  ///
  /// In en, this message translates to:
  /// **'No {what} config yet — run Test all first'**
  String emberQuickPresetsNoConfigYetRun(String what);

  /// No description provided for @emberQuickPresetsNoPeerOfThat.
  ///
  /// In en, this message translates to:
  /// **'No peer of that config carried traffic.'**
  String get emberQuickPresetsNoPeerOfThat;

  /// No description provided for @emberQuickPresetsOneTapNoList.
  ///
  /// In en, this message translates to:
  /// **'One tap, no list digging.'**
  String get emberQuickPresetsOneTapNoList;

  /// No description provided for @emberQuickPresetsQuickConnect.
  ///
  /// In en, this message translates to:
  /// **'Quick connect'**
  String get emberQuickPresetsQuickConnect;

  /// No description provided for @emberQuickPresetsThatConfigCouldNot.
  ///
  /// In en, this message translates to:
  /// **'That config could not start — trying another is safe.'**
  String get emberQuickPresetsThatConfigCouldNot;

  /// No description provided for @emberSandboxTestSheet3Probes.
  ///
  /// In en, this message translates to:
  /// **'{latDigits}/3 probes'**
  String emberSandboxTestSheet3Probes(String latDigits);

  /// No description provided for @emberSandboxTestSheetConnectionHold.
  ///
  /// In en, this message translates to:
  /// **'Connection hold'**
  String get emberSandboxTestSheetConnectionHold;

  /// No description provided for @emberSandboxTestSheetMs.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} ms'**
  String emberSandboxTestSheetMs(String latDigits);

  /// No description provided for @emberSandboxTestSheetMs2.
  ///
  /// In en, this message translates to:
  /// **'{ms} · {ms2} · {ms3} ms'**
  String emberSandboxTestSheetMs2(String ms, String ms2, String ms3);

  /// No description provided for @emberServiceCheckSheetIsolatedTestTheLive.
  ///
  /// In en, this message translates to:
  /// **'Isolated test — the live tunnel is untouched.'**
  String get emberServiceCheckSheetIsolatedTestTheLive;

  /// No description provided for @emberServiceCheckSheetMs.
  ///
  /// In en, this message translates to:
  /// **'{latDigits} ms · {latDigits2}'**
  String emberServiceCheckSheetMs(String latDigits, String latDigits2);

  /// No description provided for @emberServiceCheckSheetNoAnswer.
  ///
  /// In en, this message translates to:
  /// **'No answer'**
  String get emberServiceCheckSheetNoAnswer;

  /// No description provided for @emberServiceCheckSheetNoServicesWereChecked.
  ///
  /// In en, this message translates to:
  /// **'No services were checked.'**
  String get emberServiceCheckSheetNoServicesWereChecked;

  /// No description provided for @emberServiceCheckSheetServicesThroughThisNode.
  ///
  /// In en, this message translates to:
  /// **'Services through this node'**
  String get emberServiceCheckSheetServicesThroughThisNode;

  /// No description provided for @emberSettingsPageHidePassword.
  ///
  /// In en, this message translates to:
  /// **'Hide password'**
  String get emberSettingsPageHidePassword;

  /// No description provided for @emberSettingsPageShowPassword.
  ///
  /// In en, this message translates to:
  /// **'Show password'**
  String get emberSettingsPageShowPassword;

  /// No description provided for @emberSettingsPageText.
  ///
  /// In en, this message translates to:
  /// **'+{value}'**
  String emberSettingsPageText(String value);

  /// No description provided for @emberSettingsPageText2.
  ///
  /// In en, this message translates to:
  /// **'{dnsAnswer} {error}'**
  String emberSettingsPageText2(String dnsAnswer, String error);

  /// No description provided for @emberSettingsPageText3.
  ///
  /// In en, this message translates to:
  /// **'{dnsAnswer} {ltr}'**
  String emberSettingsPageText3(String dnsAnswer, String ltr);

  /// No description provided for @emberSettingsPageText4.
  ///
  /// In en, this message translates to:
  /// **'{dnsNetworkAnswer} {ltr}'**
  String emberSettingsPageText4(String dnsNetworkAnswer, String ltr);

  /// No description provided for @emberSettingsPageText5.
  ///
  /// In en, this message translates to:
  /// **'{portOf}'**
  String emberSettingsPageText5(String portOf);

  /// No description provided for @emberSettingsPageText6.
  ///
  /// In en, this message translates to:
  /// **'→ {resolved}'**
  String emberSettingsPageText6(String resolved);

  /// No description provided for @emberSettingsPageTheSettingsCouldNot.
  ///
  /// In en, this message translates to:
  /// **'The settings could not be loaded.'**
  String get emberSettingsPageTheSettingsCouldNot;

  /// No description provided for @emberSigninDialogEmberSignInFailed.
  ///
  /// In en, this message translates to:
  /// **'Ember sign-in failed: {message}'**
  String emberSigninDialogEmberSignInFailed(String message);

  /// No description provided for @emberSigninDialogFinishTheSignIn.
  ///
  /// In en, this message translates to:
  /// **'Finish the sign-in on Mozilla’s page in the browser window.'**
  String get emberSigninDialogFinishTheSignIn;

  /// No description provided for @emberSigninDialogMozillaSPageAsks.
  ///
  /// In en, this message translates to:
  /// **'Mozilla’s page asks for everything, including any security code — nothing is typed here.'**
  String get emberSigninDialogMozillaSPageAsks;

  /// No description provided for @emberSigninDialogOpenTheSignIn.
  ///
  /// In en, this message translates to:
  /// **'Open the sign-in page'**
  String get emberSigninDialogOpenTheSignIn;

  /// No description provided for @emberSigninDialogOrWithYourPassword.
  ///
  /// In en, this message translates to:
  /// **'or with your password'**
  String get emberSigninDialogOrWithYourPassword;

  /// No description provided for @emberSigninDialogSignInWithBrowser.
  ///
  /// In en, this message translates to:
  /// **'Sign in with browser'**
  String get emberSigninDialogSignInWithBrowser;

  /// No description provided for @emberSigninDialogSignInWithBrowser2.
  ///
  /// In en, this message translates to:
  /// **'Sign in with browser instead'**
  String get emberSigninDialogSignInWithBrowser2;

  /// No description provided for @emberWorldMapText.
  ///
  /// In en, this message translates to:
  /// **'{text}|{value}'**
  String emberWorldMapText(String text, String value);

  /// No description provided for @emberSettingsPage1234.
  ///
  /// In en, this message translates to:
  /// **'1.2.3.4  10.0.0.0/8'**
  String get emberSettingsPage1234;

  /// No description provided for @emberWidgetsAzRbaycanDili.
  ///
  /// In en, this message translates to:
  /// **'Azərbaycan dili'**
  String get emberWidgetsAzRbaycanDili;

  /// No description provided for @emberWidgetsBahasaIndonesia.
  ///
  /// In en, this message translates to:
  /// **'Bahasa Indonesia'**
  String get emberWidgetsBahasaIndonesia;

  /// No description provided for @emberSettingsPageCloudflareDnsOverTls.
  ///
  /// In en, this message translates to:
  /// **'Cloudflare (DNS over TLS)'**
  String get emberSettingsPageCloudflareDnsOverTls;

  /// No description provided for @emberQuickPresetsNoConfigIsSelected.
  ///
  /// In en, this message translates to:
  /// **'No config is selected.'**
  String get emberQuickPresetsNoConfigIsSelected;

  /// No description provided for @emberWidgetsPortuguSBrasil.
  ///
  /// In en, this message translates to:
  /// **'Português (Brasil)'**
  String get emberWidgetsPortuguSBrasil;

  /// No description provided for @emberQuickPresetsThatConfigCannotRun.
  ///
  /// In en, this message translates to:
  /// **'That config cannot run on this build.'**
  String get emberQuickPresetsThatConfigCannotRun;

  /// No description provided for @emberQuickPresetsThatConfigNeedsThe.
  ///
  /// In en, this message translates to:
  /// **'That config needs the network gateway, and this network has none.'**
  String get emberQuickPresetsThatConfigNeedsThe;

  /// No description provided for @emberWidgetsTiNgViT.
  ///
  /// In en, this message translates to:
  /// **'Tiếng Việt'**
  String get emberWidgetsTiNgViT;

  /// No description provided for @emberOverviewPageText.
  ///
  /// In en, this message translates to:
  /// **'{ip}:{port}'**
  String emberOverviewPageText(String ip, String port);

  /// No description provided for @emberProfileCountryText.
  ///
  /// In en, this message translates to:
  /// **'South Africa'**
  String get emberProfileCountryText;

  /// No description provided for @emberLabelRunning.
  ///
  /// In en, this message translates to:
  /// **'Running'**
  String get emberLabelRunning;

  /// No description provided for @emberLabelUnverified.
  ///
  /// In en, this message translates to:
  /// **'Unverified'**
  String get emberLabelUnverified;

  /// No description provided for @emberLabelConfig.
  ///
  /// In en, this message translates to:
  /// **'Config'**
  String get emberLabelConfig;

  /// No description provided for @emberLabelNode.
  ///
  /// In en, this message translates to:
  /// **'Node'**
  String get emberLabelNode;

  /// No description provided for @emberLabelExit.
  ///
  /// In en, this message translates to:
  /// **'Exit'**
  String get emberLabelExit;

  /// No description provided for @emberLabelSort.
  ///
  /// In en, this message translates to:
  /// **'Sort'**
  String get emberLabelSort;

  /// No description provided for @emberLabelTesting.
  ///
  /// In en, this message translates to:
  /// **'Testing'**
  String get emberLabelTesting;

  /// No description provided for @emberLabelOrder.
  ///
  /// In en, this message translates to:
  /// **'Order'**
  String get emberLabelOrder;

  /// No description provided for @emberLabelTriggers.
  ///
  /// In en, this message translates to:
  /// **'Triggers'**
  String get emberLabelTriggers;

  /// No description provided for @emberLabelAutoConnect.
  ///
  /// In en, this message translates to:
  /// **'Auto-connect'**
  String get emberLabelAutoConnect;

  /// No description provided for @emberLabelStop.
  ///
  /// In en, this message translates to:
  /// **'Stop'**
  String get emberLabelStop;

  /// No description provided for @emberLabelStopping.
  ///
  /// In en, this message translates to:
  /// **'Stopping…'**
  String get emberLabelStopping;

  /// No description provided for @emberLabelBack.
  ///
  /// In en, this message translates to:
  /// **'Back'**
  String get emberLabelBack;

  /// No description provided for @emberLabelRemember.
  ///
  /// In en, this message translates to:
  /// **'Remember'**
  String get emberLabelRemember;

  /// No description provided for @emberLabelWorks.
  ///
  /// In en, this message translates to:
  /// **'Works'**
  String get emberLabelWorks;

  /// No description provided for @emberLabelEffective.
  ///
  /// In en, this message translates to:
  /// **'Effective'**
  String get emberLabelEffective;

  /// No description provided for @emberLabelOriginal.
  ///
  /// In en, this message translates to:
  /// **'Original'**
  String get emberLabelOriginal;

  /// No description provided for @emberLabelExpired.
  ///
  /// In en, this message translates to:
  /// **'Expired'**
  String get emberLabelExpired;

  /// No description provided for @emberLabelAssistant.
  ///
  /// In en, this message translates to:
  /// **'Assistant'**
  String get emberLabelAssistant;

  /// No description provided for @emberLabelEndpoint.
  ///
  /// In en, this message translates to:
  /// **'Endpoint'**
  String get emberLabelEndpoint;

  /// No description provided for @emberLabelPrepare.
  ///
  /// In en, this message translates to:
  /// **'Prepare'**
  String get emberLabelPrepare;

  /// No description provided for @emberLabelAutoReconnect.
  ///
  /// In en, this message translates to:
  /// **'Auto-reconnect'**
  String get emberLabelAutoReconnect;

  /// No description provided for @emberLabelUsername.
  ///
  /// In en, this message translates to:
  /// **'Username'**
  String get emberLabelUsername;

  /// No description provided for @emberLabelStable.
  ///
  /// In en, this message translates to:
  /// **'Stable'**
  String get emberLabelStable;

  /// No description provided for @emberLabelBeta.
  ///
  /// In en, this message translates to:
  /// **'Beta'**
  String get emberLabelBeta;

  /// No description provided for @emberLabelQuarantine.
  ///
  /// In en, this message translates to:
  /// **'Quarantine'**
  String get emberLabelQuarantine;

  /// No description provided for @emberLabelPull.
  ///
  /// In en, this message translates to:
  /// **'Pull'**
  String get emberLabelPull;

  /// No description provided for @emberLabelKeep.
  ///
  /// In en, this message translates to:
  /// **'Keep'**
  String get emberLabelKeep;

  /// No description provided for @emberLabelTested.
  ///
  /// In en, this message translates to:
  /// **'Tested'**
  String get emberLabelTested;

  /// No description provided for @emberLabelQuarantined.
  ///
  /// In en, this message translates to:
  /// **'Quarantined'**
  String get emberLabelQuarantined;

  /// No description provided for @emberLabelStopped.
  ///
  /// In en, this message translates to:
  /// **'Stopped.'**
  String get emberLabelStopped;

  /// No description provided for @emberLabelSmart.
  ///
  /// In en, this message translates to:
  /// **'Smart'**
  String get emberLabelSmart;

  /// No description provided for @emberLabelPrivate.
  ///
  /// In en, this message translates to:
  /// **'Private'**
  String get emberLabelPrivate;

  /// No description provided for @emberLabelCall.
  ///
  /// In en, this message translates to:
  /// **'Call'**
  String get emberLabelCall;

  /// No description provided for @emberLabelProvider.
  ///
  /// In en, this message translates to:
  /// **'Provider'**
  String get emberLabelProvider;

  /// No description provided for @emberLabelRoom.
  ///
  /// In en, this message translates to:
  /// **'Room'**
  String get emberLabelRoom;

  /// No description provided for @emberLabelClient.
  ///
  /// In en, this message translates to:
  /// **'Client'**
  String get emberLabelClient;

  /// No description provided for @emberLabelResolver.
  ///
  /// In en, this message translates to:
  /// **'Resolver'**
  String get emberLabelResolver;

  /// No description provided for @emberLabelReEnter.
  ///
  /// In en, this message translates to:
  /// **'Re-enter'**
  String get emberLabelReEnter;

  /// No description provided for @emberLabelReplace.
  ///
  /// In en, this message translates to:
  /// **'Replace'**
  String get emberLabelReplace;

  /// No description provided for @emberLabelPrevious.
  ///
  /// In en, this message translates to:
  /// **'Previous'**
  String get emberLabelPrevious;

  /// No description provided for @emberLabelNext.
  ///
  /// In en, this message translates to:
  /// **'Next'**
  String get emberLabelNext;

  /// No description provided for @emberLabelKeepAlive.
  ///
  /// In en, this message translates to:
  /// **'Keep-alive'**
  String get emberLabelKeepAlive;

  /// No description provided for @emberLabelDiagnostics.
  ///
  /// In en, this message translates to:
  /// **'Diagnostics'**
  String get emberLabelDiagnostics;

  /// No description provided for @emberLabelDelay.
  ///
  /// In en, this message translates to:
  /// **'Delay'**
  String get emberLabelDelay;

  /// No description provided for @emberLabelUpload.
  ///
  /// In en, this message translates to:
  /// **'Upload'**
  String get emberLabelUpload;

  /// No description provided for @emberLabelFlow.
  ///
  /// In en, this message translates to:
  /// **'Flow'**
  String get emberLabelFlow;

  /// No description provided for @emberLabelHost.
  ///
  /// In en, this message translates to:
  /// **'Host'**
  String get emberLabelHost;

  /// No description provided for @emberLabelFingerprint.
  ///
  /// In en, this message translates to:
  /// **'Fingerprint'**
  String get emberLabelFingerprint;

  /// No description provided for @emberLabelUser.
  ///
  /// In en, this message translates to:
  /// **'User'**
  String get emberLabelUser;

  /// No description provided for @emberLabelObfs.
  ///
  /// In en, this message translates to:
  /// **'Obfs'**
  String get emberLabelObfs;

  /// No description provided for @emberLabelAntiFilter.
  ///
  /// In en, this message translates to:
  /// **'Anti-filter'**
  String get emberLabelAntiFilter;

  /// No description provided for @emberLabelConditions.
  ///
  /// In en, this message translates to:
  /// **'Conditions'**
  String get emberLabelConditions;

  /// No description provided for @emberLabelWorkers.
  ///
  /// In en, this message translates to:
  /// **'Workers'**
  String get emberLabelWorkers;

  /// No description provided for @emberLabelResume.
  ///
  /// In en, this message translates to:
  /// **'Resume'**
  String get emberLabelResume;

  /// No description provided for @emberLabelReachable.
  ///
  /// In en, this message translates to:
  /// **'Reachable'**
  String get emberLabelReachable;

  /// No description provided for @emberLabelMilliseconds.
  ///
  /// In en, this message translates to:
  /// **'Milliseconds'**
  String get emberLabelMilliseconds;

  /// No description provided for @emberLabelLabel.
  ///
  /// In en, this message translates to:
  /// **'Label'**
  String get emberLabelLabel;

  /// No description provided for @emberLabelWarning.
  ///
  /// In en, this message translates to:
  /// **'Warning'**
  String get emberLabelWarning;

  /// No description provided for @emberLabelDebug.
  ///
  /// In en, this message translates to:
  /// **'Debug'**
  String get emberLabelDebug;

  /// No description provided for @emberLabelEndpoints.
  ///
  /// In en, this message translates to:
  /// **'Endpoints'**
  String get emberLabelEndpoints;

  /// No description provided for @emberLabelBoth.
  ///
  /// In en, this message translates to:
  /// **'Both'**
  String get emberLabelBoth;

  /// No description provided for @emberLabelDefault.
  ///
  /// In en, this message translates to:
  /// **'Default'**
  String get emberLabelDefault;

  /// No description provided for @emberLabelFirewall.
  ///
  /// In en, this message translates to:
  /// **'Firewall'**
  String get emberLabelFirewall;

  /// No description provided for @emberLabelAggressive.
  ///
  /// In en, this message translates to:
  /// **'Aggressive'**
  String get emberLabelAggressive;

  /// No description provided for @emberLabelBalanced.
  ///
  /// In en, this message translates to:
  /// **'Balanced'**
  String get emberLabelBalanced;

  /// No description provided for @emberLabelThorough.
  ///
  /// In en, this message translates to:
  /// **'Thorough'**
  String get emberLabelThorough;

  /// No description provided for @emberLabelStealth.
  ///
  /// In en, this message translates to:
  /// **'Stealth'**
  String get emberLabelStealth;

  /// No description provided for @emberLabelIronclad.
  ///
  /// In en, this message translates to:
  /// **'Ironclad'**
  String get emberLabelIronclad;

  /// No description provided for @emberLabelTurbo.
  ///
  /// In en, this message translates to:
  /// **'Turbo'**
  String get emberLabelTurbo;

  /// No description provided for @emberLabelPrivacy.
  ///
  /// In en, this message translates to:
  /// **'Privacy'**
  String get emberLabelPrivacy;

  /// No description provided for @emberLabelIdentity.
  ///
  /// In en, this message translates to:
  /// **'Identity'**
  String get emberLabelIdentity;

  /// No description provided for @emberLabelObfuscation.
  ///
  /// In en, this message translates to:
  /// **'Obfuscation'**
  String get emberLabelObfuscation;

  /// No description provided for @emberLabelPerformance.
  ///
  /// In en, this message translates to:
  /// **'Performance'**
  String get emberLabelPerformance;

  /// No description provided for @emberLabelRandom.
  ///
  /// In en, this message translates to:
  /// **'Random'**
  String get emberLabelRandom;

  /// No description provided for @emberLabelDual.
  ///
  /// In en, this message translates to:
  /// **'Dual'**
  String get emberLabelDual;

  /// No description provided for @emberLabelReset.
  ///
  /// In en, this message translates to:
  /// **'Reset'**
  String get emberLabelReset;

  /// No description provided for @emberLabelReload.
  ///
  /// In en, this message translates to:
  /// **'Reload'**
  String get emberLabelReload;

  /// No description provided for @emberLabelRefresh.
  ///
  /// In en, this message translates to:
  /// **'Refresh'**
  String get emberLabelRefresh;

  /// No description provided for @emberLabelSubscription.
  ///
  /// In en, this message translates to:
  /// **'Subscription'**
  String get emberLabelSubscription;

  /// No description provided for @emberLabelPinned.
  ///
  /// In en, this message translates to:
  /// **'Pinned'**
  String get emberLabelPinned;

  /// No description provided for @emberLabelPanel.
  ///
  /// In en, this message translates to:
  /// **'Panel'**
  String get emberLabelPanel;

  /// No description provided for @emberLabelReconnect.
  ///
  /// In en, this message translates to:
  /// **'Reconnect'**
  String get emberLabelReconnect;

  /// No description provided for @emberLabelRotate.
  ///
  /// In en, this message translates to:
  /// **'Rotate'**
  String get emberLabelRotate;

  /// No description provided for @emberLabelSaving.
  ///
  /// In en, this message translates to:
  /// **'Saving…'**
  String get emberLabelSaving;

  /// No description provided for @emberLabelAuto.
  ///
  /// In en, this message translates to:
  /// **'Auto'**
  String get emberLabelAuto;

  /// No description provided for @emberLabelRoute.
  ///
  /// In en, this message translates to:
  /// **'Route'**
  String get emberLabelRoute;

  /// No description provided for @emberLabelNumber.
  ///
  /// In en, this message translates to:
  /// **'Number'**
  String get emberLabelNumber;

  /// No description provided for @emberLabelOn.
  ///
  /// In en, this message translates to:
  /// **'On'**
  String get emberLabelOn;

  /// No description provided for @emberLabelApply.
  ///
  /// In en, this message translates to:
  /// **'Apply'**
  String get emberLabelApply;

  /// No description provided for @emberDailyReportProblemConnectFailure.
  ///
  /// In en, this message translates to:
  /// **'Connect failure'**
  String get emberDailyReportProblemConnectFailure;

  /// No description provided for @emberDailyReportProblemProofUnverified.
  ///
  /// In en, this message translates to:
  /// **'Adopted without proof'**
  String get emberDailyReportProblemProofUnverified;

  /// No description provided for @emberDailyReportProblemDnsFailure.
  ///
  /// In en, this message translates to:
  /// **'DNS resolution failure'**
  String get emberDailyReportProblemDnsFailure;

  /// No description provided for @emberDailyReportProblemHandshakeTimeout.
  ///
  /// In en, this message translates to:
  /// **'Handshake timeout'**
  String get emberDailyReportProblemHandshakeTimeout;

  /// No description provided for @emberDailyReportProblemCoreStartFailure.
  ///
  /// In en, this message translates to:
  /// **'Core start failure'**
  String get emberDailyReportProblemCoreStartFailure;

  /// No description provided for @emberDailyReportProblemPreviousSessionCrash.
  ///
  /// In en, this message translates to:
  /// **'Previous session ended abruptly'**
  String get emberDailyReportProblemPreviousSessionCrash;

  /// No description provided for @emberDailyReportProblemImportRejection.
  ///
  /// In en, this message translates to:
  /// **'Import rejected'**
  String get emberDailyReportProblemImportRejection;

  /// No description provided for @emberDailyReportProblemSidecarFailure.
  ///
  /// In en, this message translates to:
  /// **'Sidecar start failure'**
  String get emberDailyReportProblemSidecarFailure;

  /// No description provided for @emberDailyReportProblemRegionhopLockout.
  ///
  /// In en, this message translates to:
  /// **'RegionHop panel lockout'**
  String get emberDailyReportProblemRegionhopLockout;

  /// No description provided for @emberDailyReportProblemLeakWarning.
  ///
  /// In en, this message translates to:
  /// **'Possible traffic leak'**
  String get emberDailyReportProblemLeakWarning;

  /// No description provided for @emberFilteringProbeUdpTraffic.
  ///
  /// In en, this message translates to:
  /// **'UDP traffic'**
  String get emberFilteringProbeUdpTraffic;

  /// No description provided for @emberFilteringProbeDnsAnswers.
  ///
  /// In en, this message translates to:
  /// **'DNS answers'**
  String get emberFilteringProbeDnsAnswers;

  /// No description provided for @emberFilteringProbeSniName.
  ///
  /// In en, this message translates to:
  /// **'SNI: {host}'**
  String emberFilteringProbeSniName(String host);

  /// No description provided for @emberFilteringProbeUdpOk.
  ///
  /// In en, this message translates to:
  /// **'A DNS query to 8.8.8.8 over UDP was answered in {ms} ms.'**
  String emberFilteringProbeUdpOk(String ms);

  /// No description provided for @emberFilteringProbeUdpBlocked.
  ///
  /// In en, this message translates to:
  /// **'No answer to a UDP DNS query — UDP is filtered or dropped on this network, so UDP-based tunnels struggle here.'**
  String get emberFilteringProbeUdpBlocked;

  /// No description provided for @emberFilteringProbeDnsInconclusive.
  ///
  /// In en, this message translates to:
  /// **'One of the two lookups failed, so the answers cannot be compared on this network.'**
  String get emberFilteringProbeDnsInconclusive;

  /// No description provided for @emberFilteringProbeDnsOk.
  ///
  /// In en, this message translates to:
  /// **'The system resolver and a clean DoH resolver agree on www.google.com.'**
  String get emberFilteringProbeDnsOk;

  /// No description provided for @emberFilteringProbeDnsDifferent.
  ///
  /// In en, this message translates to:
  /// **'The system resolver answers www.google.com with addresses a clean resolver never returns ({addresses}) — DNS is being intercepted or poisoned here.'**
  String emberFilteringProbeDnsDifferent(String addresses);

  /// No description provided for @emberFilteringProbeSniOk.
  ///
  /// In en, this message translates to:
  /// **'A TLS handshake naming {host} completed in {ms} ms.'**
  String emberFilteringProbeSniOk(String host, String ms);

  /// No description provided for @emberFilteringProbeSniBlocked.
  ///
  /// In en, this message translates to:
  /// **'The TLS handshake naming {host} failed — the name itself is likely filtered on this network.'**
  String emberFilteringProbeSniBlocked(String host);

  /// No description provided for @emberFilteringProbeIpv6Present.
  ///
  /// In en, this message translates to:
  /// **'This device has a routable IPv6 address on this network.'**
  String get emberFilteringProbeIpv6Present;

  /// No description provided for @emberFilteringProbeIpv6Absent.
  ///
  /// In en, this message translates to:
  /// **'No routable IPv6 address on this network — IPv4 only, which is what the tunnels assume.'**
  String get emberFilteringProbeIpv6Absent;

  /// No description provided for @emberAutomationVerdictInconclusive.
  ///
  /// In en, this message translates to:
  /// **'Inconclusive'**
  String get emberAutomationVerdictInconclusive;

  /// No description provided for @emberWireguardUncoveredIpv6OnlyNote.
  ///
  /// In en, this message translates to:
  /// **'IPv6-only profile — IPv4 traffic stays outside the tunnel and keeps your current IP address.'**
  String get emberWireguardUncoveredIpv6OnlyNote;

  /// No description provided for @emberWireguardUncoveredIpv4OnlyNote.
  ///
  /// In en, this message translates to:
  /// **'IPv4-only profile — IPv6 traffic stays outside the tunnel and keeps your current IP address.'**
  String get emberWireguardUncoveredIpv4OnlyNote;

  /// No description provided for @emberWireguardUncoveredIpv6OnlyChip.
  ///
  /// In en, this message translates to:
  /// **'IPv6-only — IPv4 stays outside'**
  String get emberWireguardUncoveredIpv6OnlyChip;

  /// No description provided for @emberWireguardUncoveredIpv4OnlyChip.
  ///
  /// In en, this message translates to:
  /// **'IPv4-only — IPv6 stays outside'**
  String get emberWireguardUncoveredIpv4OnlyChip;

  /// No description provided for @emberRegionhopConnecting.
  ///
  /// In en, this message translates to:
  /// **'Connecting'**
  String get emberRegionhopConnecting;

  /// No description provided for @emberRegionhopFailed.
  ///
  /// In en, this message translates to:
  /// **'Failed'**
  String get emberRegionhopFailed;

  /// No description provided for @emberRegionhopStopped.
  ///
  /// In en, this message translates to:
  /// **'Stopped'**
  String get emberRegionhopStopped;

  /// No description provided for @emberRegionhopErrorUnreachable.
  ///
  /// In en, this message translates to:
  /// **'Panel unreachable — check the server and the panel URL.'**
  String get emberRegionhopErrorUnreachable;

  /// No description provided for @emberRegionhopErrorNotFound.
  ///
  /// In en, this message translates to:
  /// **'Panel not found at this address — paste the full panel URL, including its path.'**
  String get emberRegionhopErrorNotFound;

  /// No description provided for @emberRegionhopErrorLoginFailed.
  ///
  /// In en, this message translates to:
  /// **'Panel login failed — check the password.'**
  String get emberRegionhopErrorLoginFailed;

  /// No description provided for @emberRegionhopErrorLockout.
  ///
  /// In en, this message translates to:
  /// **'Too many failed logins — the panel locks for 5 minutes. Wait, then try once.'**
  String get emberRegionhopErrorLockout;

  /// No description provided for @emberRegionhopErrorBadResponse.
  ///
  /// In en, this message translates to:
  /// **'The panel answered in an unexpected way.'**
  String get emberRegionhopErrorBadResponse;

  /// No description provided for @emberRegionhopBlockNoBridge.
  ///
  /// In en, this message translates to:
  /// **'Bridge not set up for this location — paste its credentials line.'**
  String get emberRegionhopBlockNoBridge;

  /// No description provided for @emberRegionhopBlockPortMismatch.
  ///
  /// In en, this message translates to:
  /// **'Bridge credentials don\'t match the panel\'s port for this location — paste the line from the latest setup.'**
  String get emberRegionhopBlockPortMismatch;

  /// No description provided for @emberRegionhopBlockConnecting.
  ///
  /// In en, this message translates to:
  /// **'Tunnel is still connecting…'**
  String get emberRegionhopBlockConnecting;

  /// No description provided for @emberRegionhopBlockFailed.
  ///
  /// In en, this message translates to:
  /// **'Tunnel failed — Start it to try again.'**
  String get emberRegionhopBlockFailed;

  /// No description provided for @emberRegionhopBlockStopped.
  ///
  /// In en, this message translates to:
  /// **'Tunnel is stopped — Start it first.'**
  String get emberRegionhopBlockStopped;

  /// No description provided for @emberRegionhopRelayLineShape.
  ///
  /// In en, this message translates to:
  /// **'Line {line}: expected \"name port user password\".'**
  String emberRegionhopRelayLineShape(String line);

  /// No description provided for @emberRegionhopRelayLinePort.
  ///
  /// In en, this message translates to:
  /// **'Line {line}: \"{value}\" is not a port.'**
  String emberRegionhopRelayLinePort(String line, String value);

  /// No description provided for @emberRegionhopRelayLineDuplicate.
  ///
  /// In en, this message translates to:
  /// **'Line {line}: a second entry for \"{name}\" — the first entry wins; delete the duplicate.'**
  String emberRegionhopRelayLineDuplicate(String line, String name);

  /// No description provided for @warpCountryTitle.
  ///
  /// In en, this message translates to:
  /// **'Warp country'**
  String get warpCountryTitle;

  /// No description provided for @warpCountryAuto.
  ///
  /// In en, this message translates to:
  /// **'Auto (nearest)'**
  String get warpCountryAuto;

  /// No description provided for @warpCountryFastest.
  ///
  /// In en, this message translates to:
  /// **'Fastest measured'**
  String get warpCountryFastest;

  /// No description provided for @warpCountryPinging.
  ///
  /// In en, this message translates to:
  /// **'Pinging…'**
  String get warpCountryPinging;

  /// No description provided for @warpCountryNotMeasured.
  ///
  /// In en, this message translates to:
  /// **'Not measured'**
  String get warpCountryNotMeasured;

  /// No description provided for @warpCountryDead.
  ///
  /// In en, this message translates to:
  /// **'Dead'**
  String get warpCountryDead;

  /// No description provided for @warpCountryNoIpv6.
  ///
  /// In en, this message translates to:
  /// **'This network has no IPv6 route, so NAT64 Warp exits cannot be measured or used here.'**
  String get warpCountryNoIpv6;

  /// No description provided for @warpCountryExit.
  ///
  /// In en, this message translates to:
  /// **'Exit'**
  String get warpCountryExit;

  /// No description provided for @warpCountryCustomGateway.
  ///
  /// In en, this message translates to:
  /// **'Custom gateway'**
  String get warpCountryCustomGateway;

  /// No description provided for @warpCountrySelected.
  ///
  /// In en, this message translates to:
  /// **'Selected'**
  String get warpCountrySelected;

  /// No description provided for @cloudflareTitle.
  ///
  /// In en, this message translates to:
  /// **'Cloudflare'**
  String get cloudflareTitle;

  /// No description provided for @cloudflareAccounts.
  ///
  /// In en, this message translates to:
  /// **'Accounts'**
  String get cloudflareAccounts;

  /// No description provided for @cloudflareNoAccount.
  ///
  /// In en, this message translates to:
  /// **'No account added yet.'**
  String get cloudflareNoAccount;

  /// No description provided for @cloudflareAddAccount.
  ///
  /// In en, this message translates to:
  /// **'Add account'**
  String get cloudflareAddAccount;

  /// No description provided for @cloudflareEmail.
  ///
  /// In en, this message translates to:
  /// **'Email'**
  String get cloudflareEmail;

  /// No description provided for @cloudflareApiToken.
  ///
  /// In en, this message translates to:
  /// **'API token'**
  String get cloudflareApiToken;

  /// No description provided for @cloudflareAddAccountHint.
  ///
  /// In en, this message translates to:
  /// **'Enter your Cloudflare account\'s API token or Global API Key. The token is stored sealed and is never shown.'**
  String get cloudflareAddAccountHint;

  /// No description provided for @cloudflareScheme.
  ///
  /// In en, this message translates to:
  /// **'Auth scheme'**
  String get cloudflareScheme;

  /// No description provided for @cloudflareUnknown.
  ///
  /// In en, this message translates to:
  /// **'Unknown'**
  String get cloudflareUnknown;

  /// No description provided for @cloudflareVerified.
  ///
  /// In en, this message translates to:
  /// **'Verified'**
  String get cloudflareVerified;

  /// No description provided for @cloudflareUnverified.
  ///
  /// In en, this message translates to:
  /// **'Unverified'**
  String get cloudflareUnverified;

  /// No description provided for @cloudflareRelayTitle.
  ///
  /// In en, this message translates to:
  /// **'Warp identity relay'**
  String get cloudflareRelayTitle;

  /// No description provided for @cloudflareRelayNotDeployed.
  ///
  /// In en, this message translates to:
  /// **'Relay not deployed yet.'**
  String get cloudflareRelayNotDeployed;

  /// No description provided for @cloudflareVersion.
  ///
  /// In en, this message translates to:
  /// **'Version'**
  String get cloudflareVersion;

  /// No description provided for @cloudflareDeployRelay.
  ///
  /// In en, this message translates to:
  /// **'Deploy relay'**
  String get cloudflareDeployRelay;

  /// No description provided for @cloudflareDeployers.
  ///
  /// In en, this message translates to:
  /// **'Deployers'**
  String get cloudflareDeployers;

  /// No description provided for @cloudflareNeedAccount.
  ///
  /// In en, this message translates to:
  /// **'Add an account first to deploy.'**
  String get cloudflareNeedAccount;

  /// No description provided for @cloudflareUsage.
  ///
  /// In en, this message translates to:
  /// **'Usage'**
  String get cloudflareUsage;

  /// No description provided for @cloudflareNoUsage.
  ///
  /// In en, this message translates to:
  /// **'No usage in the last 7 days.'**
  String get cloudflareNoUsage;

  /// No description provided for @cloudflareUpdateAvailable.
  ///
  /// In en, this message translates to:
  /// **'Update available'**
  String get cloudflareUpdateAvailable;

  /// No description provided for @cloudGroupReceivedConfigs.
  ///
  /// In en, this message translates to:
  /// **'Received configs'**
  String get cloudGroupReceivedConfigs;

  /// No description provided for @cloudGroupShowAll.
  ///
  /// In en, this message translates to:
  /// **'All ({count})'**
  String cloudGroupShowAll(int count);

  /// No description provided for @cloudGroupShowLess.
  ///
  /// In en, this message translates to:
  /// **'Show less'**
  String get cloudGroupShowLess;

  /// No description provided for @cloudGroupFooter.
  ///
  /// In en, this message translates to:
  /// **'Open a group to send it to V2Ray, combine it with a clean IP, or delete it. The number on each row is how many configs it holds.'**
  String get cloudGroupFooter;

  /// No description provided for @cloudGroupConfigs.
  ///
  /// In en, this message translates to:
  /// **'Configs'**
  String get cloudGroupConfigs;

  /// No description provided for @cloudGroupSpeedBoost.
  ///
  /// In en, this message translates to:
  /// **'Speed boost'**
  String get cloudGroupSpeedBoost;

  /// No description provided for @cloudGroupCombine.
  ///
  /// In en, this message translates to:
  /// **'Combine with a fixed IP'**
  String get cloudGroupCombine;

  /// No description provided for @cloudGroupCombineSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Find a clean IP and ride these configs on it'**
  String get cloudGroupCombineSubtitle;

  /// No description provided for @cloudGroupCombineFooter.
  ///
  /// In en, this message translates to:
  /// **'These configs leave through whatever address Cloudflare hands out at that moment. Combining means first finding clean IPs and then riding these same configs on them — usually several times faster. The step-by-step assistant comes with you and does the combining, testing and transferring itself.'**
  String get cloudGroupCombineFooter;

  /// No description provided for @cloudGroupConnectionPage.
  ///
  /// In en, this message translates to:
  /// **'Connection page'**
  String get cloudGroupConnectionPage;

  /// No description provided for @cloudGroupMoveToV2Ray.
  ///
  /// In en, this message translates to:
  /// **'Move {count} configs to the connection page'**
  String cloudGroupMoveToV2Ray(int count);

  /// No description provided for @cloudGroupAllOnConnectionPage.
  ///
  /// In en, this message translates to:
  /// **'All of them are on the connection page'**
  String get cloudGroupAllOnConnectionPage;

  /// No description provided for @cloudGroupSentResult.
  ///
  /// In en, this message translates to:
  /// **'{sent} sent, {already} already there'**
  String cloudGroupSentResult(int sent, int already);

  /// No description provided for @cloudGroupSentResultBad.
  ///
  /// In en, this message translates to:
  /// **'{sent} sent, {already} already there, {bad} could not be read'**
  String cloudGroupSentResultBad(int sent, int already, int bad);

  /// No description provided for @cloudGroupCopyAll.
  ///
  /// In en, this message translates to:
  /// **'Copy all'**
  String get cloudGroupCopyAll;

  /// No description provided for @cloudGroupCopied.
  ///
  /// In en, this message translates to:
  /// **'Copied'**
  String get cloudGroupCopied;

  /// No description provided for @cloudGroupAndMore.
  ///
  /// In en, this message translates to:
  /// **'and {count} more configs.'**
  String cloudGroupAndMore(int count);

  /// No description provided for @cloudGroupDelete.
  ///
  /// In en, this message translates to:
  /// **'Delete this group'**
  String get cloudGroupDelete;

  /// No description provided for @cloudGroupDeleteConfirm.
  ///
  /// In en, this message translates to:
  /// **'Are you sure? Tap again to delete'**
  String get cloudGroupDeleteConfirm;

  /// No description provided for @cloudGroupDeleteFooter.
  ///
  /// In en, this message translates to:
  /// **'Deleting the group only clears this list. Configs you have already moved to the connection page stay where they are.'**
  String get cloudGroupDeleteFooter;

  /// No description provided for @cloudGroupManage.
  ///
  /// In en, this message translates to:
  /// **'Manage'**
  String get cloudGroupManage;

  /// No description provided for @cfnetDoctorTitle.
  ///
  /// In en, this message translates to:
  /// **'Cloudflare Doctor'**
  String get cfnetDoctorTitle;

  /// No description provided for @cfnetDoctorSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Find where the line to Cloudflare breaks.'**
  String get cfnetDoctorSubtitle;

  /// No description provided for @cfnetDiagnosisOnly.
  ///
  /// In en, this message translates to:
  /// **'Diagnosis only — nothing here changes a connection. The strategy learning stays off.'**
  String get cfnetDiagnosisOnly;

  /// No description provided for @cfnetRunDiagnosis.
  ///
  /// In en, this message translates to:
  /// **'Run diagnosis'**
  String get cfnetRunDiagnosis;

  /// No description provided for @cfnetStop.
  ///
  /// In en, this message translates to:
  /// **'Stop'**
  String get cfnetStop;

  /// No description provided for @cfnetVerdicts.
  ///
  /// In en, this message translates to:
  /// **'Verdicts'**
  String get cfnetVerdicts;

  /// No description provided for @cfnetEvidence.
  ///
  /// In en, this message translates to:
  /// **'Evidence'**
  String get cfnetEvidence;

  /// No description provided for @cfnetNoEvidence.
  ///
  /// In en, this message translates to:
  /// **'No evidence rows yet.'**
  String get cfnetNoEvidence;

  /// No description provided for @cfnetCopyReport.
  ///
  /// In en, this message translates to:
  /// **'Copy report'**
  String get cfnetCopyReport;

  /// No description provided for @cfnetCopied.
  ///
  /// In en, this message translates to:
  /// **'Copied.'**
  String get cfnetCopied;

  /// No description provided for @cfnetNetwork.
  ///
  /// In en, this message translates to:
  /// **'Network'**
  String get cfnetNetwork;

  /// No description provided for @cfnetStrategiesTitle.
  ///
  /// In en, this message translates to:
  /// **'CFNet strategies'**
  String get cfnetStrategiesTitle;

  /// No description provided for @cfnetStrategiesCount.
  ///
  /// In en, this message translates to:
  /// **'{count} strategies in the catalog'**
  String cfnetStrategiesCount(Object count);

  /// No description provided for @cfnetMethodsSkipped.
  ///
  /// In en, this message translates to:
  /// **'Methods are not measured in this build — no throwaway-core measure is wired, so they report SKIPPED.'**
  String get cfnetMethodsSkipped;

  /// No description provided for @cfnetNoLearned.
  ///
  /// In en, this message translates to:
  /// **'Nothing learned on this network yet — run a diagnosis first.'**
  String get cfnetNoLearned;

  /// No description provided for @emberXraySwitchKeepsTunnelRestartsConnections.
  ///
  /// In en, this message translates to:
  /// **'Switching keeps the tunnel up, but current connections restart.'**
  String get emberXraySwitchKeepsTunnelRestartsConnections;
}

class _AppLocalizationsDelegate
    extends LocalizationsDelegate<AppLocalizations> {
  const _AppLocalizationsDelegate();

  @override
  Future<AppLocalizations> load(Locale locale) {
    return SynchronousFuture<AppLocalizations>(lookupAppLocalizations(locale));
  }

  @override
  bool isSupported(Locale locale) => <String>[
    'ar',
    'az',
    'bn',
    'en',
    'es',
    'fa',
    'fr',
    'hu',
    'id',
    'pt',
    'ru',
    'tr',
    'vi',
    'zh',
  ].contains(locale.languageCode);

  @override
  bool shouldReload(_AppLocalizationsDelegate old) => false;
}

AppLocalizations lookupAppLocalizations(Locale locale) {
  // Lookup logic when language+script codes are specified.
  switch (locale.languageCode) {
    case 'zh':
      {
        switch (locale.scriptCode) {
          case 'Hant':
            return AppLocalizationsZhHant();
        }
        break;
      }
  }

  // Lookup logic when only language code is specified.
  switch (locale.languageCode) {
    case 'ar':
      return AppLocalizationsAr();
    case 'az':
      return AppLocalizationsAz();
    case 'bn':
      return AppLocalizationsBn();
    case 'en':
      return AppLocalizationsEn();
    case 'es':
      return AppLocalizationsEs();
    case 'fa':
      return AppLocalizationsFa();
    case 'fr':
      return AppLocalizationsFr();
    case 'hu':
      return AppLocalizationsHu();
    case 'id':
      return AppLocalizationsId();
    case 'pt':
      return AppLocalizationsPt();
    case 'ru':
      return AppLocalizationsRu();
    case 'tr':
      return AppLocalizationsTr();
    case 'vi':
      return AppLocalizationsVi();
    case 'zh':
      return AppLocalizationsZh();
  }

  throw FlutterError(
    'AppLocalizations.delegate failed to load unsupported locale "$locale". This is likely '
    'an issue with the localizations generation tool. Please file an issue '
    'on GitHub with a reproducible sample app and the gen-l10n configuration '
    'that was used.',
  );
}
