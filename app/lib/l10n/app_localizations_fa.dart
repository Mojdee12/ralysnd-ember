// ignore: unused_import
import 'package:intl/intl.dart' as intl;

import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for Persian (`fa`).
class AppLocalizationsFa extends AppLocalizations {
  AppLocalizationsFa([String locale = 'fa']) : super(locale);

  @override
  String get appTitle => 'Ralysnd Ember';

  @override
  String get navOverview => 'نمای کلی';

  @override
  String get navAccounts => 'حساب‌ها';

  @override
  String get navSettings => 'تنظیمات';

  @override
  String get stateConnected => 'متصل';

  @override
  String get stateConnecting => 'در حال اتصال…';

  @override
  String get stateWaiting => 'در انتظار';

  @override
  String get waitingForAccount =>
      'برای اتصال، در بخش حساب‌ها یک Firefox Account اضافه کنید.';

  @override
  String get waitingForEnabledAccount =>
      'همه حساب‌ها خاموش هستند. یکی را در صفحه حساب‌ها روشن کنید.';

  @override
  String get stateError => 'خطا';

  @override
  String get stateUnknown => 'نامشخص';

  @override
  String get restartProxy => 'راه‌اندازی دوباره پروکسی';

  @override
  String copied(String value) {
    return '$value کپی شد';
  }

  @override
  String get activeAccount => 'حساب فعال';

  @override
  String get noActiveAccount => 'حساب فعالی نیست';

  @override
  String get quotaNotRead => 'حجم هنوز خوانده نشده';

  @override
  String get unlimited => 'نامحدود';

  @override
  String usedOf(String used, String limit) {
    return '$used از $limit مصرف شده';
  }

  @override
  String resets(String date) {
    return 'بازنشانی در $date';
  }

  @override
  String switchAt(int percent) {
    return 'تعویض حساب در $percent٪';
  }

  @override
  String get publicIp => 'IP عمومی';

  @override
  String get testConnection => 'تست اتصال';

  @override
  String get testing => 'در حال تست…';

  @override
  String get testFailed => 'ناموفق';

  @override
  String milliseconds(int value) {
    return '$value میلی‌ثانیه';
  }

  @override
  String get justNow => 'همین الان';

  @override
  String minutesAgo(int n) {
    return '$n دقیقه پیش';
  }

  @override
  String hoursAgo(int n) {
    return '$n ساعت پیش';
  }

  @override
  String daysAgo(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count روز پیش',
    );
    return '$_temp0';
  }

  @override
  String atTime(String time) {
    return 'ساعت $time';
  }

  @override
  String durationDays(int d, int h) {
    return '$d روز و $h ساعت';
  }

  @override
  String durationHours(int h, int m) {
    return '$h ساعت و $m دقیقه';
  }

  @override
  String durationMinutes(int m, int s) {
    return '$m دقیقه و $s ثانیه';
  }

  @override
  String durationSeconds(int s) {
    return '$s ثانیه';
  }

  @override
  String accountsGuide(String size) {
    return 'هر حساب Firefox ماهی $size حجم دارد. می‌توانید چند حساب اضافه کنید؛ وقتی حجم یکی تمام شود، برنامه خودش به حساب بعدی می‌رود.';
  }

  @override
  String accountsOrderNote(int percent) {
    return 'به ترتیب همین فهرست؛ هر حساب تا $percent٪ و آخرین حساب تا تمام شدن حجم.';
  }

  @override
  String get addAccount => 'افزودن حساب';

  @override
  String lowQuotaNotice(String left, String size) {
    return 'حجم حساب فعلی رو به اتمام است ($left مانده). با افزودن یک حساب دیگر، $size حجم دیگر خواهید داشت.';
  }

  @override
  String get noAccounts => 'هنوز حسابی نیست';

  @override
  String get noAccountsHint => 'برای اتصال یک Firefox Account اضافه کنید.';

  @override
  String get createAccountTitle => 'حساب Firefox ندارید؟';

  @override
  String get createAccountHint =>
      'در accounts.firefox.com یک حساب رایگان بسازید، بعد برگردید و «افزودن حساب» را بزنید.';

  @override
  String get moveUp => 'بالا بردن';

  @override
  String get moveDown => 'پایین بردن';

  @override
  String get statusActive => 'فعال';

  @override
  String get statusReady => 'آماده';

  @override
  String get statusNeedsSignIn => 'نیاز به ورود';

  @override
  String get statusReserved => 'رزروشده';

  @override
  String get statusUnavailable => 'در دسترس نیست';

  @override
  String statusUnavailableUntil(String date) {
    return 'تا $date در دسترس نیست';
  }

  @override
  String get statusDisabled => 'غیرفعال';

  @override
  String get statusEnabled => 'فعال';

  @override
  String get useNow => 'استفاده';

  @override
  String get signInAgain => 'ورود دوباره';

  @override
  String reasonQuotaThreshold(int percent) {
    return 'حجم این حساب به $percent٪ رسید و حساب بعدی فعال شد.';
  }

  @override
  String get reasonQuotaExhausted =>
      'حجم این ماه تمام شده؛ بعد از بازنشانی ماهانه دوباره استفاده می‌شود.';

  @override
  String get reasonSignInRequired =>
      'برای استفاده از این حساب، دوباره وارد شوید.';

  @override
  String get reasonSignInConfirm =>
      'Mozilla می‌خواهد ورود تأیید شود: «ورود دوباره» را بزنید (فقط کد لازم است).';

  @override
  String reasonSignInFailed(String detail) {
    return 'ورود خودکار ناموفق بود ($detail). دوباره وارد شوید.';
  }

  @override
  String reasonSignInWait(String time) {
    return 'ورود خودکار قبلی کمی بعد از کار افتاد؛ تلاش بعدی ساعت $time است.';
  }

  @override
  String reasonSignInRetry(String detail, String time) {
    return 'ورود خودکار کامل نشد ($detail)؛ ساعت $time دوباره تلاش می‌شود.';
  }

  @override
  String get reasonNotEntitled =>
      'Mozilla این حساب را نپذیرفت؛ بعداً دوباره تلاش می‌شود.';

  @override
  String get more => 'بیشتر';

  @override
  String get refreshQuota => 'به‌روزرسانی حجم';

  @override
  String get remove => 'حذف';

  @override
  String get removeTitle => 'حساب حذف شود؟';

  @override
  String removeBody(String name) {
    return '$name و اطلاعات ورود ذخیره‌شده آن از این کامپیوتر حذف می‌شود. بعداً می‌توانید دوباره اضافه‌اش کنید.';
  }

  @override
  String get unlimitedQuota => 'حجم نامحدود';

  @override
  String get signInTitle => 'ورود';

  @override
  String get signInIntro => 'با Firefox Account وارد شوید.';

  @override
  String get email => 'ایمیل';

  @override
  String get emailInvalid => 'ایمیل حساب را وارد کنید';

  @override
  String get password => 'رمز عبور';

  @override
  String get passwordEmpty => 'رمز عبور را وارد کنید';

  @override
  String get show => 'نمایش';

  @override
  String get hide => 'پنهان';

  @override
  String get signIn => 'ورود';

  @override
  String get continueLabel => 'ادامه';

  @override
  String get done => 'تمام';

  @override
  String get close => 'بستن';

  @override
  String get cancel => 'انصراف';

  @override
  String get tryAgain => 'تلاش دوباره';

  @override
  String get signingIn => 'در حال ورود…';

  @override
  String get accountReady => 'حساب آماده است';

  @override
  String get accountReadyHint => 'به انتهای فهرست حساب‌ها اضافه شد.';

  @override
  String get captchaLabel => 'حروف داخل تصویر';

  @override
  String get codeLabel => 'کد';

  @override
  String get captchaBroken => 'تصویر CAPTCHA نمایش داده نشد.';

  @override
  String stepEmailCode(String email) {
    return 'Mozilla یک کد به $email فرستاد. آن را اینجا وارد کنید.';
  }

  @override
  String get stepTotp => 'کد برنامه احراز هویت را وارد کنید.';

  @override
  String stepUnblockCode(String email) {
    return 'Mozilla این ورود را غیرعادی می‌داند و یک کد رفع مسدودی به $email فرستاد. آن را اینجا وارد کنید.';
  }

  @override
  String get stepCaptcha => 'حروف داخل تصویر را وارد کنید.';

  @override
  String stepEmailLink(String email) {
    return 'لینک تأییدی را که Mozilla به $email فرستاد باز کنید. ادامه کار خودکار است.';
  }

  @override
  String get signInFailed => 'حساب اضافه نشد.';

  @override
  String get signInCancelled => 'ورود لغو شد.';

  @override
  String get signInNoAccount => 'هیچ Firefox Account با این ایمیل وجود ندارد.';

  @override
  String get signInNoAccountHint =>
      'ایمیل را بررسی کنید، یا با همین ایمیل یک Firefox Account رایگان در سایت Mozilla بسازید، آن را از صندوق ایمیلتان تأیید کنید و بعد اینجا اضافه‌اش کنید.';

  @override
  String get createAccountButton => 'ساخت Firefox Account';

  @override
  String get signInWrongPassword => 'رمز عبور اشتباه است.';

  @override
  String get signInNoPassword =>
      'این حساب رمز ندارد؛ با گوگل یا اپل ساخته شده است. یک رمز بگذارید و بعد با همان رمز اینجا وارد شوید.';

  @override
  String get setPasswordButton => 'گذاشتن رمز';

  @override
  String get signInTooManyAttempts =>
      'تلاش‌ها بیش از حد بود. کمی صبر کنید و دوباره امتحان کنید.';

  @override
  String get signInUnblockRejected =>
      'کد رفع مسدودی پذیرفته نشد. کد آخرین ایمیل Mozilla را وارد کنید.';

  @override
  String get signInWrongCode =>
      'کد اشتباه است یا منقضی شده. کد آخرین ایمیل Mozilla را وارد کنید؛ با ارسال کد جدید، کد قبلی دیگر کار نمی‌کند.';

  @override
  String get signInWrongTotp =>
      'کد اشتباه است. کدی را که الان برنامه احراز هویت نشان می‌دهد وارد کنید.';

  @override
  String get signInTooManyCodes =>
      'کدهای اشتباه زیادی وارد شد. ورود را از اول شروع کنید.';

  @override
  String get signInTimedOut => 'ورود بیش از حد طول کشید. دوباره شروع کنید.';

  @override
  String get signInNetwork =>
      'به Mozilla وصل نشد. اینترنت را بررسی کنید و دوباره امتحان کنید.';

  @override
  String get coreConnecting => 'در حال اتصال به هسته…';

  @override
  String get coreLost => 'ارتباط با هسته قطع شد. در حال تلاش دوباره…';

  @override
  String get cantReachCore => 'دسترسی به هسته ممکن نیست';

  @override
  String get startingCore => 'در حال اجرای هسته…';

  @override
  String get retry => 'تلاش دوباره';

  @override
  String errNoCore(String path) {
    return 'برنامه هسته کنار اپ پیدا نشد ($path).';
  }

  @override
  String errCoreExited(String detail) {
    return 'هسته متوقف شد: $detail';
  }

  @override
  String get errNotAnswering => 'هسته پاسخ نمی‌دهد.';

  @override
  String get errRefused => 'هسته اپ را نپذیرفت؛ شاید متعلق به نسخه دیگری باشد.';

  @override
  String get settingsTitle => 'تنظیمات';

  @override
  String get sectionGeneral => 'عمومی';

  @override
  String get language => 'زبان';

  @override
  String get languageSystem => 'پیش‌فرض سیستم';

  @override
  String get theme => 'تم';

  @override
  String get themeSystem => 'سیستم';

  @override
  String get themeLight => 'روشن';

  @override
  String get themeDark => 'تیره';

  @override
  String get closeBehavior => 'هنگام بستن پنجره';

  @override
  String get closeAsk => 'هر بار بپرس';

  @override
  String get closeTray => 'پنهان شدن کنار ساعت';

  @override
  String get closeQuit => 'خروج از برنامه';

  @override
  String get sectionConnection => 'اتصال';

  @override
  String get localProxy => 'پروکسی محلی';

  @override
  String get systemProxy => 'پروکسی سیستم';

  @override
  String get sectionRouting => 'مسیریابی';

  @override
  String get routingDirect => 'اتصال مستقیم برای سایت‌های داخلی';

  @override
  String get routingDirectHint =>
      'سایت‌ها و IPهای کشور انتخاب‌شده از VPN عبور نمی‌کنند: سریع‌تر باز می‌شوند و از حجم کم نمی‌کنند.';

  @override
  String get region => 'کشور';

  @override
  String get regionIr => 'ایران';

  @override
  String get regionCn => 'چین';

  @override
  String get regionRu => 'روسیه';

  @override
  String get regionAf => 'افغانستان';

  @override
  String get regionTr => 'ترکیه';

  @override
  String get regionId => 'اندونزی';

  @override
  String get regionBr => 'برزیل';

  @override
  String get regionNone => 'هیچ‌کدام';

  @override
  String get saved => 'ذخیره شد';

  @override
  String get dataFolder => 'پوشه داده';

  @override
  String get openFolder => 'باز کردن پوشه';

  @override
  String get unofficialNote => 'کلاینت غیررسمی. وابسته به Mozilla نیست.';

  @override
  String get closeTitle => 'پنجره بسته شود؟';

  @override
  String get closeBody =>
      'وقتی برنامه کنار ساعت پنهان باشد، VPN وصل می‌ماند. با خروج، قطع می‌شود.';

  @override
  String get rememberChoice => 'انتخابم را به خاطر بسپار';

  @override
  String get minimizeToTray => 'پنهان شدن کنار ساعت';

  @override
  String get quit => 'خروج';

  @override
  String get trayOpen => 'باز کردن';

  @override
  String get trayQuit => 'خروج';

  @override
  String get trayProxyOnly => 'فقط سرویس پروکسی';

  @override
  String get traySetSystemProxy => 'تنظیم پروکسی سیستم';

  @override
  String errPortInUse(String port) {
    return 'پورت $port در اختیار برنامه دیگری است و اپ نمی‌تواند به هسته‌اش وصل شود.';
  }

  @override
  String proxyPortInUse(String port) {
    return 'پورت $port در اختیار برنامه دیگری است و پروکسی اجرا نمی‌شود.';
  }

  @override
  String get changePort => 'تغییر پورت';

  @override
  String get portDialogTitle => 'انتخاب پورت';

  @override
  String portDialogBody(String port) {
    return 'پورت $port اشغال است. یک پورت آزاد در زیر پیشنهاد شده؛ می‌توانید پورت دیگری هم وارد کنید.';
  }

  @override
  String get portChangeBody =>
      'برنامه‌ها به این پورت وصل می‌شوند. یک پورت بین 1024 تا 65535 انتخاب کنید.';

  @override
  String get portLabel => 'پورت';

  @override
  String get portInvalid => 'یک پورت بین 1024 تا 65535 وارد کنید';

  @override
  String get portBusy => 'این پورت هم اشغال است';

  @override
  String get portInUse => 'برنامه دیگری از این پورت استفاده می‌کند';

  @override
  String get save => 'ذخیره';

  @override
  String get proxyPort => 'پورت پروکسی';

  @override
  String get appPort => 'پورت اپ';

  @override
  String get welcomeTitle => 'خوش آمدید';

  @override
  String get welcomeBody =>
      'زبان و کشورتان را انتخاب کنید. سایت‌های کشورتان مستقیم و بدون VPN باز می‌شوند؛ سریع‌تر است و از حجم کم نمی‌کند.';

  @override
  String get start => 'شروع';

  @override
  String routingSuggestTitle(String country) {
    return 'مسیریابی مستقیم برای $country؟';
  }

  @override
  String routingSuggestBody(String country) {
    return 'سایت‌ها و IPهای $country مستقیم و بدون VPN باز می‌شوند. بعداً در بخش مسیریابی قابل تغییر است.';
  }

  @override
  String get yes => 'بله';

  @override
  String get notNow => 'فعلاً نه';

  @override
  String get navServers => 'سرورها';

  @override
  String get navLogs => 'لاگ‌ها';

  @override
  String get realDelay => 'تأخیر واقعی';

  @override
  String noticePort(String port) {
    return 'پروکسی Mozilla به پورت $port وصل نمی‌شود. فقط پورت‌های 80، 443، 8080 و 8443 از VPN عبور می‌کنند.';
  }

  @override
  String get noticeCommand =>
      'یک برنامه UDP خواست (بازی‌ها، تماس صوتی و تصویری). پروکسی Mozilla فقط TCP را منتقل می‌کند، پس این ترافیک عبور نمی‌کند.';

  @override
  String noticeTimes(int count, String time) {
    return '$count بار، آخرین بار $time';
  }

  @override
  String get dismiss => 'بستن';

  @override
  String get modeRecommended => 'پیشنهادی';

  @override
  String get modeFastest => 'سریع‌ترین';

  @override
  String get modeRecommendedHint => 'Mozilla مکان را برایتان انتخاب می‌کند.';

  @override
  String get modeFastestHint => 'مکانی با کمترین تأخیر در هر اتصال.';

  @override
  String get testDelay => 'تست تأخیر واقعی';

  @override
  String get testingDelay => 'در حال تست… ممکن است یک دقیقه طول بکشد';

  @override
  String get search => 'جستجو';

  @override
  String get noAnswer => 'بی‌پاسخ';

  @override
  String testedAgo(String ago) {
    return 'تست‌شده $ago';
  }

  @override
  String delaySummary(int answered, int total) {
    return '$answered از $total پاسخ دادند';
  }

  @override
  String get noServers =>
      'هنوز سروری نیست. وقتی هسته به Mozilla وصل شود، سرورها نمایش داده می‌شوند.';

  @override
  String get levelAll => 'همه';

  @override
  String get filter => 'فیلتر';

  @override
  String get follow => 'اسکرول خودکار';

  @override
  String get clear => 'پاک کردن';

  @override
  String get copyAll => 'کپی';

  @override
  String get logsCopied => 'لاگ‌ها کپی شد';

  @override
  String get noLogs => 'هنوز لاگی نیست.';

  @override
  String get sectionAccounts => 'تعویض خودکار حساب';

  @override
  String get switchThreshold => 'تعویض حساب در';

  @override
  String get switchThresholdHint =>
      'وقتی این مقدار از حجم مصرف شود، حساب بعدی جایگزین می‌شود.';

  @override
  String get sectionDns => 'DNS';

  @override
  String get dnsPreset => 'سرورهای DNS';

  @override
  String get dnsSystem => 'سیستم';

  @override
  String get dnsAuto => 'خودکار (Cloudflare، Google، Quad9)';

  @override
  String get dnsCustom => 'سفارشی';

  @override
  String get dnsCustomHint =>
      'هر خط یکی: https://…/dns-query، tls://… یا یک نشانی IP.';

  @override
  String get dnsFallback => 'استفاده از DNS سیستم اگر این‌ها پاسخ ندهند';

  @override
  String get testDns => 'تست DNS';

  @override
  String get transport => 'پروتکل';

  @override
  String get transportH3 => 'HTTP/3 (QUIC)';

  @override
  String get transportH2 => 'HTTP/2 (TCP)';

  @override
  String get directRules => 'مستقیم';

  @override
  String get directRulesHint =>
      'سایت‌ها و آدرس‌های این فهرست بدون VPN و مستقیم با اینترنت خودتان باز می‌شوند. قوانین کشوری که انتخاب کرده‌اید از قبل اینجا هست: می‌توانید خطی اضافه، ویرایش یا حذف کنید. با انتخاب کشور دیگر، قوانین آن کشور جایگزین می‌شوند.';

  @override
  String get restoreRegionRules => 'بازگرداندن قوانین کشور';

  @override
  String get blockRules => 'مسدود';

  @override
  String get blockRulesHint =>
      'سایت‌ها و آدرس‌های این فهرست اصلاً باز نمی‌شوند، نه مستقیم و نه از VPN: برای تبلیغات یا سایت‌هایی که نمی‌خواهید هیچ‌وقت باز شوند.';

  @override
  String get rulesTitle => 'قوانین';

  @override
  String get ruleSyntaxTitle => 'راهنمای نوشتن قانون';

  @override
  String get resolveDomains => 'اعمال قوانین IP روی دامنه‌ها';

  @override
  String get routingLists => 'فایل‌های Geo';

  @override
  String get listSource => 'منبع فهرست‌ها';

  @override
  String get listSourceCustom => 'تنظیم دستی';

  @override
  String listsUpdatedAgo(String ago) {
    return 'به‌روزرسانی: $ago';
  }

  @override
  String get updateLists => 'به‌روزرسانی فایل‌های Geo';

  @override
  String get listsUpdated => 'فایل‌های Geo به‌روز شدند.';

  @override
  String get testDestination => 'بررسی مسیر یک سایت';

  @override
  String get destinationHint => 'یک نام، نشانی یا URL';

  @override
  String get check => 'بررسی';

  @override
  String get routeDirect => 'مستقیم وصل می‌شود';

  @override
  String get routeProxy => 'از VPN عبور می‌کند';

  @override
  String get routeBlock => 'مسدود';

  @override
  String ruleMatched(String rule) {
    return 'قانون: $rule';
  }

  @override
  String get portRefusedNote => 'پروکسی Mozilla به این پورت وصل نمی‌شود.';

  @override
  String get sectionAdvanced => 'پیشرفته';

  @override
  String get listenAddress => 'دسترسی به پروکسی';

  @override
  String get listenLocal => '127.0.0.1 · فقط همین دستگاه';

  @override
  String get listenAll => '0.0.0.0 · همه شبکه‌ها (LAN)';

  @override
  String get proxyUsername => 'نام کاربری پروکسی';

  @override
  String get proxyPassword => 'رمز عبور پروکسی';

  @override
  String get proxyLoginHint =>
      'برنامه‌ها برای استفاده از پروکسی باید این‌ها را وارد کنند. برای استفاده بدون رمز، هر دو را خالی بگذارید.';

  @override
  String get loginBothOrNone => 'هر دو را پر کنید، یا هر دو را خالی بگذارید.';

  @override
  String get proxyLogin => 'نام کاربری و رمز پروکسی';

  @override
  String get idleSleep => 'توقف موقت هنگام عدم استفاده';

  @override
  String get sleepNever => 'هرگز';

  @override
  String sleepMinutes(int count) {
    return '$count دقیقه';
  }

  @override
  String get sleepHour => '1 ساعت';

  @override
  String get showPublicIp => 'نمایش IP عمومی';

  @override
  String get speedInNotification => 'نمایش سرعت در اعلان';

  @override
  String get liveTraffic => 'ترافیک لحظه‌ای';

  @override
  String get totalTraffic => 'ترافیک کل';

  @override
  String get verboseLogs => 'لاگ کامل';

  @override
  String get verboseLogsWarning =>
      'گزارش‌های دقیق، همهٔ مقصدهایی را که به آن‌ها متصل می‌شوید ثبت می‌کنند.';

  @override
  String get webDashboard => 'داشبورد وب';

  @override
  String get webDashboardOpen => 'باز کردن';

  @override
  String get webDashboardHint => 'تنظیمات پیشرفته و ابزارهای بیشتر';

  @override
  String numberInvalid(int min, int max) {
    return 'عددی از $min تا $max وارد کنید';
  }

  @override
  String get notifySwitchedTitle => 'حساب عوض شد';

  @override
  String notifySwitchedBody(String name) {
    return 'الان از $name استفاده می‌شود.';
  }

  @override
  String get notifySignInTitle => 'نیاز به ورود';

  @override
  String get notifySignInBody =>
      'یکی از حساب‌ها باید در صفحه حساب‌ها دوباره وارد شود.';

  @override
  String get navAbout => 'درباره';

  @override
  String get appVersionLabel => 'نسخه برنامه';

  @override
  String get coreVersionLabel => 'نسخه هسته';

  @override
  String get checkUpdates => 'بررسی به‌روزرسانی';

  @override
  String get checkingUpdates => 'در حال بررسی…';

  @override
  String get upToDate => 'آخرین نسخه را دارید.';

  @override
  String updateAvailable(String version) {
    return 'نسخه $version منتشر شده است.';
  }

  @override
  String get download => 'دانلود';

  @override
  String updateCheckFailed(String error) {
    return 'بررسی به‌روزرسانی ممکن نشد: $error';
  }

  @override
  String get updateNow => 'به‌روزرسانی';

  @override
  String updateDownloading(String version) {
    return 'در حال دانلود نسخه $version…';
  }

  @override
  String updateReady(String version) {
    return 'نسخه $version آماده نصب است.';
  }

  @override
  String updateInstalling(String version) {
    return 'در حال نصب نسخه $version؛ برنامه بسته و دوباره باز می‌شود.';
  }

  @override
  String updateFailed(String version) {
    return 'به‌روزرسانی به نسخه $version انجام نشد.';
  }

  @override
  String updateDone(String version) {
    return 'برنامه به نسخه $version به‌روز شد.';
  }

  @override
  String updateRolledBack(String version) {
    return 'به‌روزرسانی به نسخه $version کامل نشد و برنامه به نسخه قبلی برگشت.';
  }

  @override
  String get autoUpdate => 'به‌روزرسانی خودکار';

  @override
  String get autoUpdateHint =>
      'نسخه جدید در پس‌زمینه دانلود می‌شود و دفعه بعد که برنامه باز شود، نصب می‌شود.';

  @override
  String get repoNotSet => 'آدرس مخزن گیت‌هاب هنوز تنظیم نشده است.';

  @override
  String get sourceCode => 'کد منبع';

  @override
  String get tapToConnect => 'برای اتصال کلیک کنید';

  @override
  String get tapToDisconnect => 'برای قطع اتصال کلیک کنید';

  @override
  String get startOnBoot => 'اجرا با روشن شدن سیستم';

  @override
  String get connectOnStartup => 'اتصال خودکار هنگام روشن شدن';

  @override
  String get proxyServiceActive => 'سرویس پروکسی فعال';

  @override
  String get navHome => 'خانه';

  @override
  String get groupApp => 'برنامه';

  @override
  String get stateOff => 'قطع';

  @override
  String get tapToConnectPhone => 'برای اتصال ضربه بزنید';

  @override
  String get tapToDisconnectPhone => 'برای قطع اتصال ضربه بزنید';

  @override
  String lanAddress(String address) {
    return 'شبکه محلی $address';
  }

  @override
  String get recommendedLocation => 'مکان پیشنهادی';

  @override
  String dataLeftOf(String limit) {
    return 'از $limit';
  }

  @override
  String get homeLocation => 'مکان';

  @override
  String get connectedTo => 'متصل به';

  @override
  String get vpnNotAllowed =>
      'VPN به اجازه شما نیاز دارد. دوباره دکمه را بزنید و اجازه دهید.';

  @override
  String get dataUsedTitle => 'حجم مصرف‌شده';

  @override
  String get bypassApps => 'پروکسی به‌ازای هر برنامه';

  @override
  String get connectRetrying => 'اتصال برقرار نشد. اینترنت را بررسی کنید.';

  @override
  String get failUnreachable =>
      'سرورهای Mozilla روی این اینترنت فیلتر هستند. اینترنت دیگری را امتحان کنید.';

  @override
  String get failRefused =>
      'سرور Mozilla اتصال را رد کرد. چند دقیقه دیگر دوباره امتحان کنید.';

  @override
  String get failLocationRefused =>
      'این کشور برای حساب شما باز نیست. کشور دیگری انتخاب کنید.';

  @override
  String get useRecommendedLocation => 'استفاده از مکان پیشنهادی';

  @override
  String exitMismatch(String exit, String chosen) {
    return '$chosen را انتخاب کردید، اما IP شما در $exit است.';
  }

  @override
  String get failSignIn =>
      'ورود این حساب منقضی شده. از صفحه حساب‌ها دوباره وارد شوید.';

  @override
  String get failQuota => 'حجم این ماه تمام شده. حساب دیگری اضافه کنید.';

  @override
  String get failNotEntitled =>
      'این حساب از طرف Mozilla اجازه VPN ندارد. حساب دیگری اضافه کنید.';

  @override
  String get failRegion => 'سرویس Mozilla در کشور شما ارائه نمی‌شود.';

  @override
  String get failServer =>
      'سرویس Mozilla موقتاً مشکل دارد. برنامه خودش دوباره تلاش می‌کند.';

  @override
  String get failNoAccount => 'هیچ حسابی آماده نیست. صفحه حساب‌ها را باز کنید.';

  @override
  String get failTestSite =>
      'به سرور وصل شد، اما سایت‌ها باز نمی‌شوند. کشور دیگری را امتحان کنید.';

  @override
  String get failOther => 'اتصال برقرار نشد. دوباره امتحان کنید.';

  @override
  String get failNoInternet =>
      'اینترنت وصل نیست. Wi-Fi یا اینترنت موبایل را بررسی کنید.';

  @override
  String get waitingForNetwork => 'منتظر اتصال اینترنت…';

  @override
  String proxyStartFailed(String port) {
    return 'پروکسی روی پورت $port اجرا نشد. پورت دیگری انتخاب کنید.';
  }

  @override
  String get connectionSettings => 'تنظیمات اتصال';

  @override
  String get appModeExclude => 'اتصال مستقیم برنامه‌های انتخاب‌شده';

  @override
  String get appModeInclude => 'فقط برنامه‌های انتخاب‌شده از VPN';

  @override
  String get appModeExcludeHint =>
      'برنامه‌های انتخاب‌شده مستقیم وصل می‌شوند، نه از VPN؛ مثلاً اپ‌های بانکی که آدرس خارجی را نمی‌پذیرند.';

  @override
  String get appModeIncludeHint =>
      'فقط برنامه‌های انتخاب‌شده از VPN عبور می‌کنند؛ بقیه مستقیم وصل می‌شوند.';

  @override
  String fromRegionList(String region) {
    return 'پیشنهادی: در فهرست $region';
  }

  @override
  String get modeProxy => 'پروکسی';

  @override
  String get connectionMode => 'حالت اتصال';

  @override
  String get modeProxyHint =>
      'فقط برنامه‌هایی که برای پروکسی تنظیم شده‌اند از آن استفاده می‌کنند.';

  @override
  String get modeSystemProxyHint =>
      'ویندوز و بیشتر برنامه‌ها از پروکسی عبور می‌کنند.';

  @override
  String get modeSystemProxyHintOther =>
      'مرورگرها و بیشتر برنامه‌ها از پروکسی عبور می‌کنند.';

  @override
  String get suggestedApps => 'برنامه‌های پیشنهادی';

  @override
  String get showSystemApps => 'نمایش برنامه‌های سیستمی';

  @override
  String suggestedAdded(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count برنامه پیشنهادی انتخاب شد',
      zero: 'برنامه‌های پیشنهادی از قبل انتخاب شده‌اند',
    );
    return '$_temp0';
  }

  @override
  String get autoSection => 'خودکار';

  @override
  String get locationsSection => 'مکان‌ها';

  @override
  String get dnsSummaryOk => 'DNS رمزنگاری‌شده کار می‌کند';

  @override
  String dnsSummaryFailed(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count نام پیدا نشد',
    );
    return '$_temp0';
  }

  @override
  String dnsVia(String server) {
    return 'از طریق $server';
  }

  @override
  String dnsSummaryDiffers(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other:
          'DNS شبکه شما برای $count نام آدرس فیلترینگ داد. این برنامه برای آن‌ها از آن استفاده نمی‌کند.',
    );
    return '$_temp0';
  }

  @override
  String get dnsAnswer => 'پاسخ:';

  @override
  String get dnsNetworkAnswer => 'DNS شبکه:';

  @override
  String get dnsFiltered => 'فیلتر شده';

  @override
  String get rulesSyntaxTitle => 'هر خط یک قانون';

  @override
  String get ruleDomain => 'سایت و زیردامنه‌هایش';

  @override
  String get ruleFull => 'دقیقاً همین نام';

  @override
  String get ruleKeyword => 'نام‌هایی که این کلمه را دارند';

  @override
  String get ruleGeosite => 'سایت‌های یک برچسب در فایل‌های Geo';

  @override
  String get ruleGeoip => 'آدرس‌های یک کشور در فایل‌های Geo';

  @override
  String get ruleIp => 'یک آدرس یا یک شبکه';

  @override
  String get modeVpn => 'VPN';

  @override
  String get modeProxyOnly => 'فقط پروکسی';

  @override
  String get noNetwork =>
      'اتصال اینترنت برقرار نیست. اینترنت موبایل یا Wi-Fi را روشن کنید.';

  @override
  String get blockAds => 'مسدود کردن تبلیغات';

  @override
  String systemProxyTakenBy(String address) {
    return 'برنامه دیگری پروکسی سیستم را روی $address گذاشته و ترافیک از VPN نمی‌رود.';
  }

  @override
  String get systemProxyTakenOff =>
      'برنامه دیگری پروکسی سیستم را خاموش کرده و ترافیک از VPN نمی‌رود.';

  @override
  String get setSystemProxyAgain => 'دوباره تنظیم کن';

  @override
  String get modeTun => 'حالت TUN';

  @override
  String modeTunHint(String os) {
    return 'کل ترافیک $os از VPN عبور می‌کند.';
  }

  @override
  String get osWindows => 'ویندوز';

  @override
  String get osLinux => 'لینوکس';

  @override
  String get osMacos => 'مک';

  @override
  String get tunInstallWaiting => 'در انتظار اجازه برای نصب سرویس TUN…';

  @override
  String get tunInstallCancelled =>
      'حالت TUN یک بار به اجازه مدیر سیستم نیاز دارد. این اجازه داده نشد و حالت عوض نشد.';

  @override
  String tunInstallFailed(String error) {
    return 'نصب سرویس TUN ممکن نشد: $error';
  }

  @override
  String get tunStarting => 'در حال روشن کردن حالت TUN…';

  @override
  String get tunFailed => 'حالت TUN روشن نشد؛ دوباره تلاش می‌شود…';

  @override
  String get tunLost => 'حالت TUN ناگهان خاموش شد؛ دوباره تلاش می‌شود…';

  @override
  String get tunNotRunning => 'سرویس TUN اجرا نمی‌شود؛ دوباره تلاش می‌شود…';

  @override
  String get tunMissing => 'سرویس TUN نصب نیست.';

  @override
  String get tunOutdated =>
      'سرویس TUN از این برنامه قدیمی‌تر است. برای استفاده از حالت TUN دوباره نصبش کنید.';

  @override
  String get tunAppOutdated =>
      'سرویس TUN از این برنامه جدیدتر است. برای استفاده از حالت TUN برنامه را به‌روز کنید.';

  @override
  String get tunBusy => 'حالت TUN را نسخه دیگری از Firefox VPN استفاده می‌کند.';

  @override
  String get tunInstall => 'نصب';

  @override
  String get tunInstallAgain => 'نصب دوباره';

  @override
  String get trayTunMode => 'حالت TUN (همه برنامه‌ها)';

  @override
  String get removeTunService => 'حذف سرویس TUN';

  @override
  String get removeTunServiceHint =>
      'سرویس سیستمی که حالت TUN از آن استفاده می‌کند حذف می‌شود. با انتخاب دوباره حالت TUN، دوباره نصب می‌شود.';

  @override
  String get tunServiceRemoved => 'سرویس TUN حذف شد.';

  @override
  String get tunInstallPrompt =>
      'برای حالت TUN، سرویس Firefox VPN باید نصب شود.';

  @override
  String get tunRemovePrompt =>
      'برای حذف حالت TUN، سرویس Firefox VPN باید حذف شود.';

  @override
  String tunRemoveFailed(String error) {
    return 'حذف سرویس TUN ممکن نشد: $error';
  }

  @override
  String get sectionTun => 'تنظیمات TUN';

  @override
  String get tunPrograms => 'برنامه‌های بدون VPN';

  @override
  String get tunProgramsHint =>
      'مستقیم وصل می‌شوند، نه از Mozilla؛ فقط برای برنامه‌هایی که بدون VPN کار می‌کنند.';

  @override
  String get tunProgramsEmpty => 'هنوز برنامه‌ای اضافه نشده است.';

  @override
  String get addProgram => 'افزودن برنامه';

  @override
  String get programFiles => 'برنامه‌ها';

  @override
  String get tunProgramAll => 'همه ترافیک';

  @override
  String get tunProgramAllHint => 'کل برنامه مستقیم وصل می‌شود.';

  @override
  String get tunProgramUdp => 'فقط UDP';

  @override
  String get tunProgramUdpHint =>
      'فقط ترافیک UDP آن مستقیم وصل می‌شود؛ بقیه از VPN عبور می‌کند.';

  @override
  String get udpNoticeSetting => 'اعلان مسدود شدن UDP';

  @override
  String udpNoticeBody(String program) {
    return 'برنامه $program می‌خواست تماس بگیرد یا آنلاین بازی کند، ولی در حالت TUN این ترافیک (UDP) از VPN عبور نمی‌کند.';
  }

  @override
  String get udpNoticeAction => 'ترافیک UDP آن مستقیم برود';

  @override
  String get dontShowAgain => 'دیگر نشان نده';

  @override
  String udpDirectAdded(String program) {
    return 'ترافیک UDP برنامه $program از این به بعد مستقیم وصل می‌شود.';
  }

  @override
  String get addRunningProgram => 'از برنامه‌های در حال اجرا';

  @override
  String get addProgramFile => 'انتخاب فایل…';

  @override
  String get addProgramName => 'نوشتن نام…';

  @override
  String get programNameHint =>
      'نام فایل برنامه، مثل steam.exe؛ علامت * یعنی هر متنی (steam* یعنی همه برنامه‌های Steam).';

  @override
  String get runningProgramsEmpty => 'برنامه دیگری در حال اجرا نیست.';

  @override
  String get tabLog => 'لاگ';

  @override
  String get tabConnections => 'اتصال‌ها';

  @override
  String get connectionsEmpty => 'هنوز اتصالی نیست.';

  @override
  String connectionsOpen(int count) {
    return 'باز: $count';
  }

  @override
  String get connTime => 'زمان';

  @override
  String get connRoute => 'قانون';

  @override
  String get connDestination => 'مقصد';

  @override
  String get connInbound => 'ورودی';

  @override
  String get connProtocol => 'پروتکل';

  @override
  String get connColumns => 'ستون‌ها';

  @override
  String get connTraffic => 'حجم';

  @override
  String get connDuration => 'مدت';

  @override
  String get connRouteVpn => 'پروکسی';

  @override
  String get connRouteDirect => 'مستقیم';

  @override
  String get connRouteBlocked => 'مسدود';

  @override
  String get connRoutePort => 'پورت غیرمجاز';

  @override
  String get connRouteFailed => 'ناموفق';

  @override
  String get accountsTitle => 'حساب‌های من';

  @override
  String get activeBadge => 'فعال';

  @override
  String get addByPaste => 'افزودن از کلیپ‌بورد';

  @override
  String get addByQr => 'اسکن کد QR';

  @override
  String get addFirefoxAccount => 'افزودن حساب Firefox';

  @override
  String get addManual => 'افزودن دستی';

  @override
  String get addSubscription => 'افزودن اشتراک';

  @override
  String get addressRequired => 'آدرس سرور را وارد کنید.';

  @override
  String get allServers => 'همه سرورها';

  @override
  String get allSettings => 'همه تنظیمات';

  @override
  String get allowInsecure => 'اجازه اتصال ناامن (رد کردن بررسی گواهی)';

  @override
  String get autoRotation => 'چرخش خودکار';

  @override
  String get backupData => 'پشتیبان‌گیری از داده‌های V2Ray';

  @override
  String get blockDomains => 'دامنه‌های مسدود';

  @override
  String get chooseServer => 'انتخاب سرور';

  @override
  String get chooseServerSub =>
      'یا بگذارید پیشنهاد هوشمند سریع‌ترین را پیدا کند';

  @override
  String get closeAction => 'بستن';

  @override
  String get connectionSection => 'اتصال';

  @override
  String get copyLink => 'کپی لینک';

  @override
  String get coreLogs => 'گزارش‌های هسته';

  @override
  String get customRules => 'قوانین مسیریابی سفارشی';

  @override
  String daysLeft(String days) {
    return '$days روز مانده';
  }

  @override
  String get delayTest => 'تست تأخیر واقعی';

  @override
  String get deleteProfile => 'حذف کانفیگ';

  @override
  String get deleteSubscription => 'حذف اشتراک';

  @override
  String get directDomains => 'دامنه‌های مستقیم';

  @override
  String get directIps => 'آی‌پی‌های مستقیم / CIDR';

  @override
  String get dnsSection => 'DNS';

  @override
  String get doh => 'DNS رمزنگاری‌شده (DoH)';

  @override
  String get dohSub => 'جستجوی نام‌ها از روی HTTPS و داخل تونل انجام می‌شود';

  @override
  String get domainStrategy => 'راهبرد دامنه';

  @override
  String get duplicate => 'ایجاد کپی';

  @override
  String get editProfile => 'ویرایش کانفیگ';

  @override
  String get enableUdp => 'رله UDP';

  @override
  String get fakeDns => 'DNS جعلی (FakeDNS)';

  @override
  String get fieldAddress => 'آدرس';

  @override
  String get fieldCongestion => 'کنترل ازدحام';

  @override
  String get fieldDownMbps => 'دانلود (Mbps)';

  @override
  String get fieldHeaderType => 'نوع هدر';

  @override
  String get fieldKeepAlive => 'Keep-Alive پایدار';

  @override
  String get fieldLocalAddress => 'آدرس محلی (مثل 172.16.0.2/32)';

  @override
  String get fieldMethod => 'روش رمزنگاری';

  @override
  String get fieldMode => 'حالت';

  @override
  String get fieldName => 'نام';

  @override
  String get fieldNetwork => 'ترابرد';

  @override
  String get fieldObfsPassword => 'رمز مبهم‌سازی (Obfs)';

  @override
  String get fieldPassword => 'رمز عبور';

  @override
  String get fieldPath => 'مسیر';

  @override
  String get fieldPeerPublicKey => 'کلید عمومی پیر';

  @override
  String get fieldPlugin => 'پلاگین';

  @override
  String get fieldPort => 'پورت';

  @override
  String get fieldPreSharedKey => 'کلید پیش‌اشتراکی (اختیاری)';

  @override
  String get fieldProtocol => 'پروتکل';

  @override
  String get fieldPublicKey => 'کلید عمومی (pbk)';

  @override
  String get fieldReserved => 'رزرو (مثل 0,0,0)';

  @override
  String get fieldSecretKey => 'کلید خصوصی';

  @override
  String get fieldSecurity => 'امنیت';

  @override
  String get fieldSeed => 'Seed';

  @override
  String get fieldShortId => 'شناسه کوتاه (sid)';

  @override
  String get fieldUdpRelayMode => 'حالت رله UDP';

  @override
  String get fieldUpMbps => 'آپلود (Mbps)';

  @override
  String get filterAll => 'همه';

  @override
  String get fragment => 'فرگمنت TLS';

  @override
  String get fragmentSub => 'بسته اول TLS را تکه می‌کند تا از فیلتر رد شود';

  @override
  String get generalSection => 'عمومی';

  @override
  String get httpPort => 'پورت HTTP محلی';

  @override
  String get importAction => 'وارد کردن';

  @override
  String importedCount(int count) {
    return '$count کانفیگ اضافه شد';
  }

  @override
  String get ipv6Route => 'مسیر IPv6';

  @override
  String get languageRow => 'زبان';

  @override
  String get licenseNote =>
      'متن‌باز تحت GPLv3؛ بر پایه کلاینت Firefox VPN از armanlife. موتور Xray همان Xray-core (مجوز MPL-2.0) با پل tun2socks است.';

  @override
  String get linkCopied => 'لینک کپی شد';

  @override
  String get localDns => 'DNS محلی (برای رابط VPN)';

  @override
  String get looseGroup => 'کانفیگ‌های من';

  @override
  String get modeMozilla => 'موزیلا';

  @override
  String get modeV2ray => 'V2Ray';

  @override
  String get msUnit => 'میلی‌ثانیه';

  @override
  String get mux => 'مالتی‌پلکس (Mux)';

  @override
  String get muxSub =>
      'چند اتصال VLESS، VMess، Trojan و Shadowsocks را هم‌زمان روی یک تونل می‌فرستد';

  @override
  String get navSubscriptions => 'اشتراک‌ها';

  @override
  String get noAccountYet => 'هنوز حسابی نیست — برای اتصال یکی اضافه کنید';

  @override
  String get noAccountsYet => 'هنوز حسابی نیست';

  @override
  String get noProfileSelected => 'اول یک کانفیگ انتخاب کنید';

  @override
  String get noProfilesYet =>
      'هنوز کانفیگی نیست. لینک بچسبانید، کد QR اسکن کنید یا اشتراک اضافه کنید.';

  @override
  String get noServersFound => 'سروری پیدا نشد';

  @override
  String get noSubscriptionsYet => 'هنوز اشتراکی نیست';

  @override
  String get noUsageInfo => 'این اشتراک مصرفی گزارش نکرده است';

  @override
  String get nothingImported => 'چیزی وارد نشد';

  @override
  String get optimalChip => 'اتصال بهینه';

  @override
  String get pasteHint =>
      'یک یا چند لینک کانفیگ (vless، vmess، trojan، ss، wireguard، hysteria2، tuic)، یک لینک اشتراک (https://…)، یا متن کامل یک اشتراک.';

  @override
  String get perAppProxy => 'مسیریابی به‌ازای هر برنامه';

  @override
  String get pingLabel => 'پینگ';

  @override
  String get manualConfigsGroup => 'کانفیگ‌های دستی';

  @override
  String bestPingResult(String name, int ms) {
    return 'بهترین: $name · $ms ms';
  }

  @override
  String lastPingLabel(String when) {
    return 'آخرین پینگ: $when';
  }

  @override
  String get notTestedYet => 'هنوز تست نشده';

  @override
  String tabSummary(int subs, int servers) {
    return '$subs اشتراک · $servers سرور';
  }

  @override
  String get presetBypassIran => 'دور زدن ایران';

  @override
  String get presetBypassLan => 'دور زدن شبکه محلی';

  @override
  String get presetDirectAll => 'همه مستقیم';

  @override
  String get presetGlobal => 'سراسری';

  @override
  String profilesCount(String count) {
    return '$count کانفیگ';
  }

  @override
  String get proxyDomains => 'دامنه‌های عبوری از پروکسی';

  @override
  String get recommendedServer => 'سرور پیشنهادی';

  @override
  String get recommendedServerSub => 'پیشنهادی • کمترین پینگ';

  @override
  String remainingGb(String gb) {
    return '$gb گیگابایت باقی‌مانده';
  }

  @override
  String remainingOf(String remaining, String total) {
    return '$remaining گیگابایت باقی‌مانده از $total گیگابایت';
  }

  @override
  String get remoteDns => 'DNS راه دور';

  @override
  String get removeAccount => 'حذف حساب';

  @override
  String get restoreData => 'بازیابی داده‌های V2Ray';

  @override
  String get restoreFailed => 'آن پشتیبان بازیابی نشد';

  @override
  String get restoreOk => 'داده‌ها بازیابی شد';

  @override
  String get routingPreset => 'پیش‌تنظیم مسیریابی';

  @override
  String get saveAction => 'ذخیره';

  @override
  String get savedNote => 'ذخیره شد — از اتصال بعدی اعمال می‌شود';

  @override
  String get searchConfig => 'جستجوی کانفیگ...';

  @override
  String get searchCountry => 'جستجوی کشور...';

  @override
  String get sectionBasic => 'سرور';

  @override
  String get sectionSecurity => 'امنیت';

  @override
  String get sectionTransport => 'ترابرد';

  @override
  String get secureConnection => 'اتصال امن برقرار است';

  @override
  String get shareQr => 'نمایش کد QR';

  @override
  String get shareQrHint =>
      'این کد را در برنامه دیگری اسکن کنید تا کانفیگ وارد شود';

  @override
  String get signInNeeded => 'نیاز به ورود دوباره';

  @override
  String get smartPick => 'پیشنهاد هوشمند • سریع‌ترین سرور';

  @override
  String get smartPickSub =>
      'هسته اندازه می‌گیرد و بهترین خروجی را انتخاب می‌کند';

  @override
  String get smartRouting => 'مسیریابی هوشمند';

  @override
  String get smartRoutingSub =>
      'سایت‌های منطقه‌ای مستقیم می‌روند؛ با روشن بودنش در حجم صرفه‌جویی می‌شود';

  @override
  String get smartIranTitle => 'مسیریابی هوشمند ایران';

  @override
  String get smartIranSubtitle =>
      'برنامه‌ها و سایت‌های ایرانی در روش‌های پوشش‌داده‌شده مستقیم می‌روند';

  @override
  String get smartIranExplain =>
      'پوشش به روش اتصال بستگی دارد. در V2Ray (از جمله انتقال‌های RegionHop و DNSTT و OLCRTC): (1) برنامه‌های ایرانی مثل بانک‌ها، اسنپ، دیوار، بله و روبیکا کاملاً بیرون از VPN می‌مانند؛ (2) آی‌پی‌های ایران از تونل بیرون می‌روند؛ و (3) دامنه‌های .ir و ده‌ها هزار سایت ایرانی دیگر مستقیم باز می‌شوند. در bridge لایهٔ 3 (فقط وقتی تنظیم L3 bridge روشن است، برای پروفایل‌های WireGuard/Tailscale): مورد (1) به‌علاوهٔ فقط دامنه‌های .ir — بدون آی‌پی‌های ایران و بدون فهرست گسترده‌تر سایت‌ها. در Mozilla و WARP و MASQUE فقط مورد (1) اعمال می‌شود. Lantern، OpenVPN، Psiphon، URnetwork و WireGuard مستقل پوشش داده نمی‌شوند. از اتصال بعدیِ بعد از روشن کردن اعمال می‌شود.';

  @override
  String get smartIranLists => 'فهرست‌ها';

  @override
  String get smartIranIpRanges => 'رنج‌های آی‌پی ایران (فقط V2Ray)';

  @override
  String get smartIranDomains => 'دامنه‌های ایرانی';

  @override
  String get smartIranDomainsValue =>
      'V2Ray: همهٔ .ir + حدود 57,000 سایت · bridge: فقط .ir';

  @override
  String get smartIranListsNote =>
      'منبع: Chocolate4U/Iran-v2ray-rules که هر روز ساخته می‌شود. این بیلد فهرست‌های روز ساخت را همراه دارد؛ به‌روزرسانی خودکار در بیلد بعدی می‌آید.';

  @override
  String get smartIranAppsOutside =>
      'برنامه‌هایی که در روش‌های پوشش‌داده‌شده بیرون می‌مانند';

  @override
  String get smartIranNoIranianApp => 'برنامهٔ ایرانی‌ای پیدا نشد';

  @override
  String get smartIranShowAll => 'نمایش همهٔ برنامه‌ها برای افزودن';

  @override
  String get smartIranIranianOnly => 'فقط برنامه‌های ایرانی';

  @override
  String get smartIranSuggested => 'پیشنهاد';

  @override
  String get smartIranAppsNote =>
      'در روش‌های پوشش‌داده‌شده، برنامه‌های ایرانی خودکار پیدا می‌شوند؛ هر کدام را می‌توانید خاموش کنید یا برنامهٔ دیگری اضافه کنید.';

  @override
  String get smartIranNoApps => 'فهرست برنامه‌های نصب‌شده خوانده نشد.';

  @override
  String smartIranIpRangesValue(String ipv4, String ipv6) {
    return 'آی‌پی نسخه 4: $ipv4 · آی‌پی نسخه 6: $ipv6';
  }

  @override
  String smartIranOutsideCount(String count) {
    return '$count برنامه در روش‌های پوشش‌داده‌شده، وقتی فعال شود، بیرون از VPN می‌ماند.';
  }

  @override
  String get sniffing => 'اسنیفینگ';

  @override
  String get socksPort => 'پورت SOCKS محلی';

  @override
  String get sortByDelay => 'مرتب‌سازی بر اساس تأخیر';

  @override
  String get sortByName => 'مرتب‌سازی بر اساس نام';

  @override
  String get speedTest => 'تست سرعت';

  @override
  String get startFailed => 'تونل شروع نشد — گزارش‌های هسته را ببینید';

  @override
  String get statusConnected => 'متصل';

  @override
  String get statusDisconnected => 'قطع';

  @override
  String get subAdded => 'اشتراک اضافه شد';

  @override
  String get subAutoUpdate => 'به‌روزرسانی خودکار';

  @override
  String get subNameHint => 'نام (اختیاری)';

  @override
  String subUsedOf(String used, String total) {
    return '$used از $total گیگابایت استفاده شده';
  }

  @override
  String get subscriptionsTitle => 'اشتراک‌ها';

  @override
  String get tagline => 'امن • سریع • خصوصی';

  @override
  String get tuicNote =>
      'TUIC ذخیره و قابل اشتراک است، اما هسته Xray خروجی TUIC ندارد و فعلاً نمی‌تواند به آن وصل شود.';

  @override
  String get unsupportedProtocol => 'هسته از این پروتکل پشتیبانی نمی‌کند';

  @override
  String get updateAll => 'به‌روزرسانی همه';

  @override
  String get updateOnLaunch => 'به‌روزرسانی هنگام اجرا اگر کهنه بود';

  @override
  String usedPercent(String percent) {
    return '$percent٪ استفاده شده';
  }

  @override
  String get versionRow => 'نسخه';

  @override
  String get working => 'در حال انجام…';

  @override
  String get subUpdateFailed => 'به‌روزرسانی ناموفق بود';

  @override
  String get updateSubscriptions => 'به‌روزرسانی اشتراک‌ها';

  @override
  String get updateThisSubscription => 'به‌روزرسانی این اشتراک';

  @override
  String get manageSubscriptions => 'مدیریت اشتراک‌ها';

  @override
  String get subNotUpdatedYet => 'هنوز به‌روزرسانی نشده';

  @override
  String subUpdateFailedAttempts(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'به‌روزرسانی ناموفق بود ($count تلاش)',
    );
    return '$_temp0';
  }

  @override
  String get infoRow => 'اطلاعات';

  @override
  String get connectAction => 'اتصال';

  @override
  String get disconnectAction => 'قطع اتصال';

  @override
  String get resetStats => 'بازنشانی آمار';

  @override
  String get mapHome => 'خانه';

  @override
  String get modePsiphon => 'سایفون';

  @override
  String get psiphonRegionAuto => 'خودکار';

  @override
  String get psiphonExitRegion => 'منطقهٔ خروجی';

  @override
  String get psiphonLocalProxies => 'پروکسی‌های محلی';

  @override
  String get psiphonVpnMode => 'VPN';

  @override
  String get psiphonProxyOnly => 'فقط پروکسی';

  @override
  String get psiphonConnectionMode => 'حالت اتصال';

  @override
  String get psiphonNextConnectHint => 'تغییرات در اتصال بعدی اعمال می‌شوند.';

  @override
  String get psiphonUpstreamProxy => 'پروکسی بالادستی';

  @override
  String get psiphonUpstreamHint =>
      'سایفون اول از این پروکسی وصل می‌شود (اختیاری). یک نشانی مثل http://user:pass@host:port یا socks5://host:port.';

  @override
  String get psiphonTransports => 'ترابردها';

  @override
  String get psiphonTransportsAuto => 'خودکار';

  @override
  String get psiphonNoAccount =>
      'نیازی به حساب نیست — سایفون رایگان و ناشناس است.';

  @override
  String get psiphonLogs => 'گزارش‌های سایفون';

  @override
  String get modeLantern => 'لنترن';

  @override
  String get lanternAutoFree => 'خودکار (رایگان)';

  @override
  String get lanternFreeHint =>
      'طرح رایگان سرور را خودکار انتخاب می‌کند — در طرح رایگان انتخاب سرور وجود ندارد.';

  @override
  String get lanternNoAccount =>
      'نیازی به حساب نیست — طرح رایگان لنترن بدون ثبت‌نام کار می‌کند.';

  @override
  String get lanternLogs => 'گزارش‌های لنترن';

  @override
  String get lanternServer => 'سرور';

  @override
  String get lanternDataCap => 'حجم رایگان';

  @override
  String get lanternLocalProxy => 'پروکسی محلی';

  @override
  String get modeWarp => 'وارپ‌پلاس';

  @override
  String get emberBuiltBy => 'Built by Ralysnd';

  @override
  String get emberCheck => 'بررسی';

  @override
  String get emberInfoCheckUpdates => 'بررسی به‌روزرسانی';

  @override
  String get emberInfoLatestBuild => 'شما از آخرین ساخت استفاده می‌کنید';

  @override
  String get emberInfoLicenses => 'مجوزهای متن‌باز';

  @override
  String emberInfoSourceGithub(String githubRepo) {
    return 'کد منبع در GitHub — $githubRepo';
  }

  @override
  String emberInfoUpdateAvailable(String latDigits) {
    return 'ساخت $latDigits در دسترس است';
  }

  @override
  String emberInfoVersionBuild(
    String versionRow,
    String latDigits,
    String latDigits2,
  ) {
    return '$versionRow $latDigits • نسخه ساخت $latDigits2';
  }

  @override
  String get emberView => 'مشاهده';

  @override
  String emberHome100(String value, String latDigits) {
    return '$value · $latDigits/100';
  }

  @override
  String get emberHomeAConnectionFailedRun =>
      'یک اتصال ناموفق بود. آزمایشگاه راهبرد DPI را اجرا کنید تا مشخص شود کدام راهبرد روی این شبکه ترافیک عبور می‌دهد.';

  @override
  String emberHomeAmneziawgHandshakeSAgo(String latDigits) {
    return 'AmneziaWG · دست‌دهی $latDigits ثانیه پیش';
  }

  @override
  String get emberHomeAmneziawgWaitingForHandshake =>
      'AmneziaWG · در انتظار دست‌دهی…';

  @override
  String get emberHomeCheckAgain => 'بررسی دوباره';

  @override
  String get emberHomeCheckExitIpQuality => 'بررسی کیفیت IP خروجی';

  @override
  String get emberHomeChecksTheSelectedServer =>
      'سرور انتخاب‌شده را مرحله‌به‌مرحله بررسی می‌کند و یافته‌ها را به زبان ساده می‌گوید.';

  @override
  String get emberHomeCloudflareRefusedTheSaved =>
      'Cloudflare هویت ذخیره‌شدهٔ WARP را رد کرد.';

  @override
  String get emberHomeConnect => 'اتصال';

  @override
  String get emberHomeConnected => 'متصل';

  @override
  String get emberHomeConnectedTheRunningConfig =>
      'متصل — پیکربندی در حال اجرا در فهرست نیست';

  @override
  String get emberHomeConnectedThisSessionRuns =>
      'متصل — این نشست روی WARP اجرا می‌شود.';

  @override
  String get emberHomeConnecting => 'در حال اتصال';

  @override
  String get emberHomeConnectionCheck => 'بررسی اتصال';

  @override
  String emberHomeCoreRestartedThisSession(String latDigits) {
    return 'هسته در این نشست $latDigits بار بازشروع شد';
  }

  @override
  String get emberHomeCouldNotCheckThe =>
      'IP خروجی بررسی نشد — سرویس جستجو پاسخ نداد.';

  @override
  String get emberHomeDatacenterIp => 'IP دیتاسنتر';

  @override
  String emberHomeDelayMs(String latDigits) {
    return 'تأخیر $latDigits میلی‌ثانیه';
  }

  @override
  String get emberHomeDisconnected => 'قطع شد';

  @override
  String get emberHomeDnsttSettings => 'تنظیمات DNSTT';

  @override
  String get emberHomeEmberwarp => 'EmberWarp';

  @override
  String get emberHomeExitAnswering => 'خروجی پاسخ می‌دهد';

  @override
  String get emberHomeExitLeg => 'پای خروجی';

  @override
  String get emberHomeExitNotVerifiedYet => 'خروجی هنوز تأیید نشده است';

  @override
  String emberHomeFailed(String pingLabel) {
    return '$pingLabel: ناموفق';
  }

  @override
  String emberHomeGbLeft(String fmtGigabytes, String fmtGigabytes2) {
    return '$fmtGigabytes / $fmtGigabytes2 گیگابایت باقی‌مانده';
  }

  @override
  String get emberHomeKnownProxy => 'پروکسی شناخته‌شده';

  @override
  String get emberHomeLastDelayTestFailed => 'آخرین آزمون تأخیر ناموفق بود';

  @override
  String emberHomeLastSessionEnded(String lastTeardownReason) {
    return 'نشست قبلی پایان یافت: $lastTeardownReason';
  }

  @override
  String emberHomeLeakWarning(String leakWarning) {
    return 'هشدار نشت: $leakWarning';
  }

  @override
  String emberHomeL3BridgeTo(String kind) {
    return 'پل L3 به $kind';
  }

  @override
  String get emberHomeMobileNetwork => 'شبکهٔ موبایل';

  @override
  String get emberHomeMozillaIsNotAnswering => 'Mozilla پاسخ نمی‌دهد';

  @override
  String get emberHomeMozillaNeedsAnAccount => 'Mozilla به حساب نیاز دارد';

  @override
  String emberHomeMs(String latDigits) {
    return '$latDigits MS';
  }

  @override
  String get emberHomeNoWarpIdentityYet =>
      'هنوز هویت WARP وجود ندارد — اولین اتصال یکی ثبت می‌کند (رایگان و ناشناس).';

  @override
  String get emberHomeNotDelayTestedYet => 'هنوز آزمون تأخیر نشده است';

  @override
  String get emberHomeOlcrtcSettings => 'تنظیمات OLCRTC';

  @override
  String get emberHomeOpenAccount => 'باز کردن حساب';

  @override
  String get emberHomePing => 'PING';

  @override
  String get emberHomePluginNotApplied => 'افزونه اعمال نشد';

  @override
  String get emberHomeProvingTraffic => 'در حال اثبات ترافیک';

  @override
  String get emberHomeRenewWarpKey => 'تمدید کلید WARP';

  @override
  String get emberHomeRunCheck => 'اجرای بررسی';

  @override
  String get emberHomeSession => 'نشست';

  @override
  String get emberHomeSession2 => 'نشست';

  @override
  String get emberHomeSignInWithA =>
      'برای استفاده از Mozilla با یک حساب Firefox در بخش حساب وارد شوید. اگر Mozilla در این منطقه مسدود است، در بخش حساب روی «آماده‌سازی اکنون» بزنید تا گذرنامهٔ آن ابتدا از طریق موتور دیگری گرفته شود — سپس خود تونل مستقیم متصل می‌شود.';

  @override
  String get emberHomeStartingMozilla => 'در حال شروع Mozilla…';

  @override
  String emberHomeSubscription(String value) {
    return 'اشتراک · $value';
  }

  @override
  String emberHomeTheConnectionToFailed(String value) {
    return 'اتصال به $value ناموفق بود. آزمایشگاه راهبرد DPI را اجرا کنید تا مشخص شود کدام راهبرد روی این شبکه ترافیک عبور می‌دهد.';
  }

  @override
  String get emberHomeTheEmberwarpSessionCould =>
      'نشست EmberWarp نتوانست شروع شود.';

  @override
  String get emberHomeTheMozillaCoreIs =>
      'هستهٔ Mozilla هنوز در حال بارگذاری است.';

  @override
  String get emberHomeTheMozillaCoreStopped =>
      'هستهٔ Mozilla دیگر پاسخ نمی‌دهد. دوباره تلاش کنید یا موتور دیگری را از بالا انتخاب کنید.';

  @override
  String get emberHomeTheSavedIdentityIs =>
      'هویت ذخیره‌شده مرده است. تمدید، یک هویت تازه ثبت می‌کند — هیچ چیز دیگری تغییر نمی‌کند.';

  @override
  String emberHomeThisSessionIsRunning(String value) {
    return 'این نشست روی $value در حال اجراست.';
  }

  @override
  String get emberHomeThisSessionLeavesThrough =>
      'این نشست پس از پروکسی از EmberWarp خارج می‌شود — سایت‌ها یک خروجی WARP می‌بینند.';

  @override
  String get emberHomeTraffic => 'ترافیک';

  @override
  String get emberHomeTunnelUp => 'تونل برقرار است';

  @override
  String get emberHomeUnderlay => 'لایهٔ زیرین';

  @override
  String get emberHomeV2raySelectedConfig => 'V2RAY · پیکربندی انتخاب‌شده';

  @override
  String get emberHomeV2raySessionsConnectDirectly =>
      'نشست‌های V2Ray مستقیم متصل می‌شوند.';

  @override
  String get emberHomeV2raySessionsLeaveThrough =>
      'نشست‌های V2Ray از خود پروکسی خارج می‌شوند.';

  @override
  String get emberHomeV2raySessionsWillConnect =>
      'نشست‌های V2Ray از طریق یک تونل DNS (DNSTT) در زیر متصل می‌شوند — به dnstt-server شما در سمت دیگر نیاز دارد.';

  @override
  String get emberHomeV2raySessionsWillConnect2 =>
      'نشست‌های V2Ray از طریق یک تونل Psiphon در زیر متصل می‌شوند.';

  @override
  String get emberHomeV2raySessionsWillConnect3 =>
      'نشست‌های V2Ray از طریق یک تونل تماس تصویری WebRTC (OLCRTC) در زیر متصل می‌شوند — به سرور olcrtc شما در همان اتاق تماس در سمت دیگر نیاز دارد.';

  @override
  String get emberHomeV2raySessionsWillConnect4 =>
      'نشست‌های V2Ray از طریق هستهٔ EmberWarp در زیر متصل می‌شوند.';

  @override
  String get emberHomeV2raySessionsWillConnect5 =>
      'نشست‌های V2Ray ابتدا از طریق پروکسی متصل می‌شوند و سپس از هستهٔ EmberWarp خارج می‌شوند — امنیت بیشتر: سایت‌ها خروجی WARP می‌بینند و پروکسی فقط ترافیک WARP را می‌بیند.';

  @override
  String get emberHomeViaMieru => 'از طریق Mieru';

  @override
  String get emberHomeViaSingBox => 'از طریق sing-box';

  @override
  String get emberHomeWalksTheLiveTunnel =>
      'تونل زنده را مرحله‌به‌مرحله بررسی می‌کند و یافته‌ها را به زبان ساده می‌گوید.';

  @override
  String get emberHomeWarpThroughCloudflareS =>
      'WARP از طریق درگاه‌های MASQUE / WireGuard کلودفلر.';

  @override
  String get emberSettingsAConfigThatFails =>
      'پیکربندی‌ای که 3 بار روی این شبکه ناموفق شود نشان‌دار می‌شود و انتخاب‌های خودکار تا بازیابی آن را رد می‌کنند';

  @override
  String get emberSettingsAConnectStartsFrom =>
      'اتصال از سریع‌ترین عضو آزموده‌شدهٔ گروه پیکربندی شروع می‌شود به‌جای آن‌که روی آن زده‌اید؛ اگر ناموفق شود جایگزینی همچنان گروه را می‌پیماید. خاموش: مانند قبل پیکربندی زده‌شده شروع می‌شود.';

  @override
  String get emberSettingsADifferentBrowserFingerprint =>
      'در هر اتصال تازه یک اثر انگشت مرورگر متفاوت (Chrome و Firefox و Safari و iOS)، برای پیکربندی‌هایی که اثر انگشت خودشان را تنظیم نمی‌کنند';

  @override
  String get emberSettingsAFailedSubscriptionFetch =>
      'واکشی ناموفق اشتراک روی انتقال دیگر دوباره تلاش می‌کند و شکست را به زبان ساده توضیح می‌دهد';

  @override
  String emberSettingsAFixedHttpProxy(String browserPort) {
    return 'یک پروکسی HTTP ثابت روی 127.0.0.1:$browserPort در هنگام اتصال. خودتان مرورگر را به آن نشانه بگیرید — چیزی برای شما پیکربندی نمی‌شود.';
  }

  @override
  String get emberSettingsANewRuleIn => 'یک قاعدهٔ تازه در سازندهٔ دیداری';

  @override
  String get emberSettingsASingleDelayTest =>
      'یک آزمون تأخیر تنها همچنین دور دوم را وقتی اتصال آزمون هنوز باز است اندازه می‌گیرد و فهرست سرور آن مقدار گرم را کنار مقدار سرد نشان می‌دهد';

  @override
  String get emberSettingsAccountsHostedProxiesAnd =>
      'حساب‌ها، پروکسی‌های میزبانی‌شده و موجودی‌ها';

  @override
  String get emberSettingsAddRule => 'افزودن قاعده';

  @override
  String get emberSettingsAfterASubscriptionUpdate =>
      'پس از به‌روزرسانی اشتراک، نام سرورهایش بی‌درنگ resolve و پاسخ‌ها نگه داشته می‌شوند تا نامی که resolve نمی‌شود هنگام به‌روزرسانی دیده شود، نه هنگام اتصال';

  @override
  String get emberSettingsAllApps => 'همهٔ برنامه‌ها';

  @override
  String get emberSettingsAllDnsPresets => 'همهٔ پیش‌تنظیم‌های DNS';

  @override
  String get emberSettingsAnyoneOnYourWi =>
      'هر کسی روی وای‌فای شما می‌تواند از تونل استفاده کند.';

  @override
  String get emberSettingsAppLock => 'قفل برنامه';

  @override
  String get emberSettingsAppUpdates => 'به‌روزرسانی‌های برنامه';

  @override
  String get emberSettingsAppliesAtNextConnect => 'در اتصال بعدی اعمال می‌شود.';

  @override
  String get emberSettingsAppliesTheFragmentSplit =>
      'تقسیم تکه را داخل اتصال (FinalMask) اعمال می‌کند به‌جای شماره‌گیر زنجیره‌ای — سازوکار جدیدتر هسته. خاموش: مانند قبل شماره‌گیر زنجیره‌ای.';

  @override
  String get emberSettingsAppliesThePacketSize =>
      'باند اندازهٔ بسته‌ای را که پیکربندی gecko در پیوندش دارد (کمینه/بیشینهٔ اندازهٔ بستهٔ gecko) از طریق موتور sing-box اعمال می‌کند. خاموش: پیکربندی‌های gecko مانند قبل بدون باند اندازه متصل می‌شوند.';

  @override
  String emberSettingsAppliesToVlessVmess(String muxSub) {
    return '$muxSub برای پیکربندی‌های VLESS و VMess و Trojan و Shadowsocks اعمال می‌شود.';
  }

  @override
  String get emberSettingsAppliesToWireguardLantern =>
      'برای تونل‌های WireGuard و Lantern و Psiphon اعمال می‌شود. هستهٔ V2Ray از DNS راه‌دور بالا استفاده می‌کند.';

  @override
  String get emberSettingsAsIs => 'همان‌طور که هست';

  @override
  String get emberSettingsAssistantAllowChanges => 'دستیار: اجازهٔ تغییرات';

  @override
  String get emberSettingsAssistantAllowChecks => 'دستیار: اجازهٔ بررسی‌ها';

  @override
  String get emberSettingsAssistantDiagnostics => 'عیب‌یابی دستیار';

  @override
  String get emberSettingsAttributeEachSessionS =>
      'تخلیهٔ باتری هر نشست را به موتوری که متصل بود نسبت بده (یک برآورد)';

  @override
  String get emberSettingsAutoFastestGroup => 'گروه خودکار-سریع‌ترین';

  @override
  String get emberSettingsAutoMtuDiscovery => 'کشف خودکار MTU';

  @override
  String get emberSettingsAutomaticPicksPreferThe =>
      'انتخاب‌های خودکار شکل پروتکلی را ترجیح می‌دهند که این شبکه پاسخ می‌دهد و از اتصال‌های گذشته آموخته شده است. خاموش: انتخاب‌ها مانند قبل نسبت به پروتکل نابینا هستند.';

  @override
  String get emberSettingsAutomationDiagnostics => 'خودکارسازی و عیب‌یابی';

  @override
  String get emberSettingsBackupSavedToA => 'پشتیبان در یک فایل ذخیره شد';

  @override
  String get emberSettingsBalancerGroupsQuarantineMembers =>
      'گروه‌های متوازن‌ساز اعضایی را که پیوسته ناموفق‌اند قرنطینه می‌کنند و ذخیره‌ها را جای آن‌ها می‌آورند. خاموش: گروه‌ها دقیقاً مانند قبل ساخته می‌شوند.';

  @override
  String get emberSettingsBatteryReport => 'گزارش باتری';

  @override
  String get emberSettingsBatteryUsageReport => 'گزارش مصرف باتری';

  @override
  String get emberSettingsBeforeAV2rayConnect =>
      'پیش از اتصال V2Ray، دربارهٔ برنامه‌های VPN یا پالایش دیگر و تنظیمات VPNای که می‌توانند با تونل تداخل کنند هشدار بده. این هشدار هرگز اتصال را مسدود نمی‌کند.';

  @override
  String get emberSettingsBetaNewestReleaseIncluding =>
      'بتا — تازه‌ترین نسخه، شامل پیش‌نسخه‌ها';

  @override
  String get emberSettingsBlockAdsTrackers => 'مسدود کردن تبلیغات و ردیاب‌ها';

  @override
  String get emberSettingsBlockAllTrafficWhile =>
      'همهٔ ترافیک را وقتی تونل پایین است مسدود کن، از جمله هنگام انتظار برای اتصال خودکار مجدد. نشست‌های Psiphon و Lantern و OpenVPN نیز پوشش داده می‌شوند (ساخت 2125)، نشست‌های URnetwork از ساخت 2156؛ Mozilla و AmneziaWG نه.';

  @override
  String get emberSettingsBlockAllTrafficWhile2 =>
      'همهٔ ترافیک را وقتی تونل پایین است مسدود کن، از جمله هنگام انتظار برای اتصال خودکار مجدد.';

  @override
  String get emberSettingsBlockQuicAllUdp => 'مسدود کردن QUIC (همهٔ UDP/443)';

  @override
  String get emberSettingsBrowserPort => 'پورت مرورگر';

  @override
  String get emberSettingsBrowserSignInFallback => 'ورود جایگزین با مرورگر';

  @override
  String get emberSettingsBuildATwoHop =>
      'یک مسیر دوسکویی بسازید: یک موتور لایهٔ زیرین زیر یکی از پیکربندی‌های شما';

  @override
  String get emberSettingsBuildRoutingRulesAs =>
      'قواعد مسیریابی را به‌صورت کارت‌های شرطی بسازید به‌جای فهرست‌های خام';

  @override
  String get emberSettingsByedpiDesyncHop => 'پرش desync بای‌دی‌پی‌آی';

  @override
  String get emberSettingsBypassChina => 'دور زدن چین';

  @override
  String get emberSettingsBypassIran => 'دور زدن ایران';

  @override
  String get emberSettingsBypassLan => 'دور زدن LAN';

  @override
  String get emberSettingsCamouflageIcon => 'آیکون استتاری';

  @override
  String get emberSettingsCancel => 'لغو';

  @override
  String get emberSettingsCancelDownload => 'لغو دانلود';

  @override
  String get emberSettingsChangesCouldNotBe => 'تغییرات روی دیسک ذخیره نشدند';

  @override
  String emberSettingsCheckTheseLines(String value) {
    return 'این خطوط را بررسی کنید: $value';
  }

  @override
  String get emberSettingsCheckingGithub => 'در حال بررسی GitHub…';

  @override
  String get emberSettingsClear => 'پاک کردن';

  @override
  String get emberSettingsConcurrentStreamsPerConnection =>
      'جریان‌های هم‌زمان در هر اتصال';

  @override
  String get emberSettingsConfigMixins => 'میکسین‌های پیکربندی';

  @override
  String emberSettingsConfigSCutRestore(String length) {
    return '$length پیکربندی بریده شد — آن‌ها را اینجا بازیابی کنید';
  }

  @override
  String get emberSettingsConflictWarnings => 'هشدارهای تداخل';

  @override
  String get emberSettingsConnectToWiFi =>
      'برای دیدن نشانی به وای‌فای متصل شوید.';

  @override
  String get emberSettingsConnectedButBlockedAlert => 'هشدار متصل-اما-مسدود';

  @override
  String get emberSettingsAutoFreezeDiagnostics => 'تشخیص خودکار فریز و تونل';

  @override
  String get emberSettingsAutoFreezeDiagnosticsSub =>
      'ثبت یافتهٔ فریز و آزمون 4 سایت ثابت از داخل تونل هنگام ناموفق بودن اثبات اتصال. خاموش: هیچ‌چیز خودکار اجرا نمی‌شود؛ بررسی دستی همچنان کار می‌کند';

  @override
  String get emberSettingsConnectionColumns => 'ستون‌های اتصال';

  @override
  String get emberSettingsCopied => 'کپی شد.';

  @override
  String get emberSettingsCoreCrashAutoRecovery =>
      'بازیابی خودکار از خرابی هسته';

  @override
  String get emberSettingsCoreEngineAndCrash =>
      'گزارش‌های هسته، موتور و خرابی برای همهٔ موتورها';

  @override
  String get emberSettingsCoreSettings => 'تنظیمات هسته';

  @override
  String get emberSettingsCoresTestingAtOnceWhen =>
      'هسته‌های در حال آزمون هم‌زمان هنگام پینگ یک اشتراک یا گروه';

  @override
  String get emberSettingsCouldNotBeRead =>
      'از هسته خوانده نشد — برای تلاش دوباره بزنید';

  @override
  String get emberSettingsCreatedOnTheNext => 'در واکشی بعدی ساخته می‌شود';

  @override
  String get emberSettingsCurrentVersion => 'نسخهٔ کنونی';

  @override
  String get emberSettingsCustomChains => 'زنجیره‌های سفارشی';

  @override
  String get emberSettingsCustomDnsHosts => 'هاست‌های DNS سفارشی';

  @override
  String emberSettingsCutAfterConsecutiveUnanswered(
    String pingSweepFailStrikes,
  ) {
    return 'برش پس از $pingSweepFailStrikes جاروب بی‌پاسخ پیاپی';
  }

  @override
  String get emberSettingsDailyProblemReport => 'گزارش روزانهٔ مشکلات';

  @override
  String emberSettingsDamagedSkipped(
    String restoreOk,
    String skipped,
    String value,
  ) {
    return '$restoreOk $skipped آسیب‌دیده $value رد شد.';
  }

  @override
  String get emberSettingsDedicatedBrowserPort => 'پورت اختصاصی مرورگر';

  @override
  String get emberSettingsDelayBetweenFragmentsMs =>
      'تأخیر بین تکه‌ها (میلی‌ثانیه)';

  @override
  String get emberSettingsDelayTestTimeout => 'مهلت آزمون تأخیر';

  @override
  String get emberSettingsDelayTestsTheStarred =>
      'پیکربندی‌های ستاره‌دار را در بازه‌ای آزمون تأخیر می‌کند تا علاقه‌مندی‌های مرده پیش از نیاز دیده شوند';

  @override
  String get emberSettingsDestinationOverrideForHttp =>
      'بازنویسی مقصد برای ترافیک HTTP';

  @override
  String get emberSettingsDestinationOverrideForQuic =>
      'بازنویسی مقصد برای ترافیک QUIC';

  @override
  String get emberSettingsDestinationOverrideForTls =>
      'بازنویسی مقصد برای TLS (SNI)';

  @override
  String get emberSettingsDeviceHwidHeader => 'هدر HWID دستگاه';

  @override
  String get emberSettingsDeviceId => 'شناسهٔ دستگاه';

  @override
  String get emberSettingsDeviceIdCopied => 'شناسهٔ دستگاه کپی شد';

  @override
  String get emberSettingsDiagnosticsPullByQr => 'کشیدن عیب‌یابی با QR';

  @override
  String get emberSettingsDialThroughTheByedpi =>
      'از طریق پروکسی desync بای‌دی‌پی‌آی در جلوی سرور پروکسی شماره‌گیری کن — راهبردهای zap آزمایشگاه DPI، انتخاب‌شده با دست. در اتصال بعدی اعمال می‌شود.';

  @override
  String get emberSettingsDisableDnsCache => 'غیرفعال کردن کش DNS';

  @override
  String emberSettingsDisconnectsAtPerSession(String latDigits) {
    return 'در $latDigits در هر نشست قطع می‌کند (در 80% هشدار می‌دهد)';
  }

  @override
  String get emberSettingsDisconnectsTheRunningEngine =>
      'وقتی دستگاه می‌خوابد، موتور در حال اجرا را قطع می‌کند به‌جای نگه داشتن تونل در طول شب. تا وقتی فرایند برنامه زنده است عمل می‌کند. خاموش: رفتار خواب بدون تغییر است.';

  @override
  String get emberSettingsDiscoverWorkingEndpointsWith =>
      'نقاط پایانی کارا را با موتور SenPaiScanner کشف کنید؛ نتایج برتر را به‌عنوان پروفایل وارد کنید';

  @override
  String get emberSettingsDnsFallback => 'جایگزین DNS';

  @override
  String get emberSettingsDnsGroup => 'گروه DNS';

  @override
  String get emberSettingsDnsTcpTlsFirst =>
      'DNS ← TCP ← TLS ← اولین درخواست، همراه با راه‌حل اولین پلهٔ ناموفق';

  @override
  String get emberSettingsDownloadedReadyToInstall =>
      'دانلود شد — آمادهٔ نصب · تأییدنشده (فید هیچ چکسامی منتشر نکرد)';

  @override
  String get emberSettingsDownloadedReadyToInstall2 =>
      'دانلود شد — آمادهٔ نصب · چکسام تأیید شد';

  @override
  String emberSettingsDownloading(String latDigits) {
    return 'در حال دانلود… $latDigits%';
  }

  @override
  String get emberSettingsDpiLabRacing => 'مسابقهٔ آزمایشگاه DPI';

  @override
  String get emberSettingsDpiStrategyLab => 'آزمایشگاه راهبرد DPI';

  @override
  String get emberSettingsDropsEveryUdpPacket =>
      'هر بستهٔ UDP به پورت 443 را می‌اندازد، QUIC باشد یا نه، تا برنامه‌ها به TCP برگردند. فقط نشست‌های V2Ray — DNS-over-QUIC را پوشش نمی‌دهد که روی نقطهٔ پایانی محلی resolve می‌شود (ساخت 2125، ممیزی A25-35).';

  @override
  String get emberSettingsDynamicProtocolSelection => 'انتخاب پویای پروتکل';

  @override
  String get emberSettingsEmberBackup => 'پشتیبان Ember';

  @override
  String get emberSettingsEmberKeptACopy =>
      'Ember یک نسخه از فایل آسیب‌دیده نگه داشت و با مقادیر پیش‌فرض شروع کرد. پین قفل برنامه و ورود همگام‌سازی GitHub شما باقی نماند — آن‌ها را اینجا دوباره تنظیم کنید.';

  @override
  String get emberSettingsEnablesTheScanPage =>
      'صفحهٔ اسکن را فعال می‌کند: دست‌دهی‌های واقعی TLS به جبهه‌های کاندیدا، رتبه‌بندی‌شده بر اساس زمان پاسخ';

  @override
  String get emberSettingsEncryptedBackupOfYour =>
      'پشتیبان رمزگذاری‌شده از پیکربندی‌های شما در GitHub خودتان';

  @override
  String get emberSettingsEngineLogs => 'گزارش‌های موتور';

  @override
  String get emberSettingsEnterAPassword => 'یک گذرواژه وارد کنید.';

  @override
  String get emberSettingsEnterAPortBetween =>
      'یک پورت بین 1024 و 65535 وارد کنید.';

  @override
  String get emberSettingsEnterAPortNumber => 'یک شماره پورت وارد کنید.';

  @override
  String get emberSettingsEnterAUsername => 'یک نام کاربری وارد کنید.';

  @override
  String get emberSettingsEnterAUsernameAnd =>
      'یک نام کاربری و گذرواژه وارد کنید — تا آن زمان پروکسی‌های محلی ورود ندارند.';

  @override
  String get emberSettingsEnterAUsernameAnd2 =>
      'یک نام کاربری و گذرواژه وارد کنید — تا آن زمان پروکسی اشتراکی ورود ندارد.';

  @override
  String emberSettingsEveryMinutes(String scheduledTestIntervalMin) {
    return 'هر $scheduledTestIntervalMin دقیقه';
  }

  @override
  String get emberSettingsExcludedExitCountries => 'کشورهای خروجی حذف‌شده';

  @override
  String get emberSettingsExitMonitor => 'ناظر خروجی';

  @override
  String get emberSettingsExperimentalMozillaSServers =>
      'آزمایشی: سرورهای Mozilla شاید HTTP/1.1 را نپذیرند. اگر اتصال ناموفق بود، به HTTP/2 بازگردید.';

  @override
  String get emberSettingsFallbackChain => 'زنجیرهٔ جایگزین';

  @override
  String get emberSettingsFallbackDns => 'DNS جایگزین';

  @override
  String get emberSettingsFallbackGroups => 'گروه‌های جایگزین';

  @override
  String get emberSettingsFastFailover => 'جایگزینی سریع';

  @override
  String get emberSettingsFetchARemoteRule =>
      'یک مجموعه‌قواعد راه‌دور بگیرید و در فهرست‌های قواعد سفارشی بالا ادغام کنید';

  @override
  String get emberSettingsFetchViaTunnel => 'واکشی از طریق تونل';

  @override
  String get emberSettingsFetchedThroughAnotherEngine =>
      'از طریق موتور دیگری گرفته شد؛ برای تازه‌سازی روی آماده‌سازی بزنید';

  @override
  String get emberSettingsFilteringProbe => 'کاوش پالایش';

  @override
  String get emberSettingsFindingTheLocalAddress => 'در حال یافتن نشانی محلی…';

  @override
  String get emberSettingsFindsWhichFrontsThis =>
      'می‌یابد این شبکه کدام جبهه‌ها را عبور می‌دهد';

  @override
  String get emberSettingsFixedPerEngineV2ray =>
      'برای هر موتور ثابت است: V2Ray و WARP توقف و تعویض سرور را ارائه می‌دهند؛ Psiphon و Lantern و OpenVPN قطع اتصال را ارائه می‌دهند.';

  @override
  String get emberSettingsForTheDomainsIn =>
      'برای دامنه‌های موجود در قواعد شما، موتور sing-box پیش از دست‌دهی واقعی یک سلام TLS جعلی با نام فریب به پالایشگر نشان می‌دهد. خاموش: مانند قبل سلام جعلی نیست.';

  @override
  String get emberSettingsFragmentInterval => 'فاصلهٔ تکه‌بندی';

  @override
  String get emberSettingsFragmentLength => 'طول تکه';

  @override
  String get emberSettingsFragmentPackets => 'تکه‌بندی بسته‌ها';

  @override
  String get emberSettingsFragmentViaFinalmask => 'تکه‌بندی از طریق FinalMask';

  @override
  String get emberSettingsGatherConfigsIntoGroups =>
      'پیکربندی‌ها را با قواعد خودتان در گروه‌ها جمع کنید (پروتکل، نام، تأخیر، …)';

  @override
  String get emberSettingsGeckoPacketSizesHysteria2 =>
      'اندازه‌های بستهٔ Gecko (Hysteria2)';

  @override
  String get emberSettingsGlobalAndIranianResolvers =>
      'ریزولورهای جهانی و ایرانی — فیلد DNS راه‌دور را پر می‌کند';

  @override
  String get emberSettingsGlobalAndIranianResolvers2 =>
      'ریزولورهای جهانی و ایرانی — فیلد DNS محلی را پر می‌کند';

  @override
  String get emberSettingsGoogleCloudflareAndQuad9 =>
      'Google و Cloudflare و Quad9 به نوبت پرسیده می‌شوند؛ آن‌که کار کند می‌ماند';

  @override
  String get emberSettingsGuardianPass => 'گذرنامهٔ گاردین';

  @override
  String get emberSettingsGuidedDiagnosis => 'تشخیص هدایت‌شده';

  @override
  String get emberSettingsHealthTestInterval => 'فاصلهٔ آزمون سلامت';

  @override
  String emberSettingsHiddenTapToChoose(String latDigits) {
    return '$latDigits پنهان — بزنید تا انتخاب کنید نمای اتصال‌ها چه نشان دهد';
  }

  @override
  String get emberSettingsHoursBetweenAutomaticSubscription =>
      'ساعت بین به‌روزرسانی‌های خودکار اشتراک';

  @override
  String get emberSettingsHowLongEachTest =>
      'هر درخواست آزمون چقدر منتظر پاسخ می‌ماند';

  @override
  String get emberSettingsHowOftenTheScheduled =>
      'آزمون زمان‌بندی‌شده هر چند وقت می‌تواند اجرا شود';

  @override
  String get emberSettingsHowThisNetworkTreats =>
      'این شبکه با UDP و DNS و نام‌های TLS چگونه رفتار می‌کند';

  @override
  String get emberSettingsHowTunnelPacketsReach =>
      'بسته‌های تونل چگونه به هستهٔ V2Ray می‌رسند. Hev پل جدید است؛ tunlink قدیمی همان پیش از 2155 است. در اتصال بعدی اعمال می‌شود.';

  @override
  String get emberSettingsIfAConnectedConfig =>
      'اگر یک پیکربندی متصل بمیرد، به‌صورت خودکار به بعدی در گروهش برو — اتصال دستی همیشه دقیقاً همان پیکربندی‌ای را امتحان می‌کند که انتخاب کردید';

  @override
  String get emberSettingsIfASidecarEngine =>
      'اگر یک موتور جانبی (sing-box و Mieru و Sudoku) وسط نشست بایستد، فقط همان موتور را یک بار بازشروع کن — تونل برقرار می‌ماند — پیش از بازگشت به اتصال دوبارهٔ کل نشست';

  @override
  String get emberSettingsIfNoMatch => 'اگر تطابقی نبود';

  @override
  String get emberSettingsIfTheTunnelDrops =>
      'اگر تونل خودبه‌خود افتاد، به‌صورت خودکار دوباره متصل شو. قطع دستی هرگز دوباره متصل نمی‌شود.';

  @override
  String get emberSettingsIfTheTunnelFreezes =>
      'اگر تونل یخ زد، شکل‌ها و سپس پیکربندی‌ها را به‌صورت خودکار عوض کن';

  @override
  String get emberSettingsIfTheV2rayCore =>
      'اگر خود هستهٔ V2Ray وسط نشست خراب شود، آن را سر جا بازشروع کن (تا سقف بودجهٔ بازشروع) به‌جای بستن یکبارهٔ VPN؛ وقتی احیا نشود نشست همچنان بسته می‌شود و دلیل را می‌گوید';

  @override
  String get emberSettingsImportRuleSetFrom => 'وارد کردن مجموعه‌قواعد از URL';

  @override
  String get emberSettingsImportSafetyFilter => 'پالایهٔ ایمنی واردات';

  @override
  String emberSettingsImportedEntriesFromRule(
    String convertedValues,
    String convertedEntries,
    String value,
  ) {
    return '$convertedValues ورودی از $convertedEntries قاعده وارد شد.$value';
  }

  @override
  String get emberSettingsInstallUnverified => 'نصب — تأییدنشده';

  @override
  String get emberSettingsInterfaceMtuForEvery =>
      'MTU رابط برای همهٔ موتورها — مقادیر کوچک‌تر روی شبکه‌هایی که بسته‌ها را تکه‌تکه می‌کنند کمک می‌کند. در اتصال بعدی اعمال می‌شود.';

  @override
  String get emberSettingsIpVersionForMozilla =>
      'نسخهٔ IP برای سرورهای Mozilla';

  @override
  String get emberSettingsIranFeatures2147 => 'قابلیت‌های ایران (2147)';

  @override
  String get emberSettingsIsoCountryCodesE =>
      'کدهای کشور ISO (مثل IR و CN و RU). انتخاب خودکار پیکربندی‌هایی را که از آنجا خارج می‌شوند رد می‌کند؛ اگر خودتان روی یکی بزنید همچنان متصل می‌شود.';

  @override
  String get emberSettingsJournalAPlainWarning =>
      'وقتی یک نشست متصل ترافیکی عبور نمی‌دهد، یک هشدار ساده ثبت کن';

  @override
  String get emberSettingsKeepAReadingOf =>
      'وقتی هیچ نشستی در حال اجرا نیست، خوانشی از نشانی مستقیم خود نگه دارید و اگر خروجی یک نشست متصل همان نشانی بود هشدار دهید — نشانهٔ فرار ترافیک از تونل است';

  @override
  String emberSettingsKeys(String latDigits) {
    return '$latDigits کلید';
  }

  @override
  String get emberSettingsKillSwitch => 'کلید قطع اضطراری';

  @override
  String get emberSettingsLanSharing => 'اشتراک‌گذاری LAN';

  @override
  String get emberSettingsLauncherShortcuts => 'میانبرهای لانچر';

  @override
  String get emberSettingsLeakDetectionWarnings => 'هشدارهای تشخیص نشت';

  @override
  String get emberSettingsLeakTest => 'آزمون نشت';

  @override
  String get emberSettingsLegacyTunlink => 'tunlink قدیمی';

  @override
  String get emberSettingsLiveUpDownRates =>
      'نرخ زندهٔ آپلود/دانلود در اعلان VPN';

  @override
  String get emberSettingsLocalDnsPresets => 'پیش‌تنظیم‌های DNS محلی';

  @override
  String get emberSettingsLocalProxy => 'پروکسی محلی';

  @override
  String get emberSettingsLongPressTheApp =>
      'آیکون برنامه را طولانی فشار دهید تا مستقیم به یک پیکربندی ستاره‌دار متصل شوید';

  @override
  String get emberSettingsMuxConcurrency => 'هم‌زمانی Mux';

  @override
  String get emberSettingsNamesUnsupportedProtocolsAt =>
      'هنگام واردات پروتکل‌های پشتیبانی‌نشده را نام می‌برد و دربارهٔ نقاط پایانی محلی و محموله‌های پیوند ردیاب‌شکل هشدار می‌دهد. هشدار می‌دهد — هرگز مسدود نمی‌کند';

  @override
  String get emberSettingsNoConfigSelected => 'پیکربندی‌ای انتخاب نشده است';

  @override
  String get emberSettingsNoProblemsRecordedToday => 'امروز مشکلی ثبت نشده است';

  @override
  String get emberSettingsNoiseDecoyHysteria2 => 'فریب نویز (Hysteria2)';

  @override
  String get emberSettingsNotCheckedYet => 'هنوز بررسی نشده است';

  @override
  String get emberSettingsNotDownloadedYetUntil =>
      'هنوز دانلود نشده — تا رسیدن آن‌ها، هر مقصدی از پروکسی عبور می‌کند. برنامه به‌صورت خودکار دوباره تلاش می‌کند.';

  @override
  String get emberSettingsNothingQuarantined => 'چیزی قرنطینه نیست';

  @override
  String get emberSettingsNotificationActions => 'اقدامات اعلان';

  @override
  String get emberSettingsOffAFailedConnect =>
      'خاموش — اتصال ناموفق، ناموفق می‌ماند';

  @override
  String get emberSettingsOffNothingIsRecorded => 'خاموش — چیزی ثبت نمی‌شود';

  @override
  String get emberSettingsOffSessionsAreNot => 'خاموش — نشست‌ها سقف ندارند';

  @override
  String get emberSettingsOffSetADonor =>
      'خاموش — در حساب یک دهنده تنظیم کنید تا گذرنامه گرفته شود';

  @override
  String get emberSettingsOffSetAPin =>
      'خاموش — یک پین برای دروازهٔ برنامه تنظیم کنید';

  @override
  String get emberSettingsOffTheLauncherShows =>
      'خاموش — لانچر آیکون Ember را نشان می‌دهد';

  @override
  String emberSettingsOn(String value) {
    return 'روشن — $value';
  }

  @override
  String get emberSettingsOnAFailedConnect =>
      'در اتصال ناموفق، بی‌درنگ سرور بعدی در همان مکان را امتحان کن';

  @override
  String get emberSettingsOnAPinIs =>
      'روشن — هنگام باز شدن برنامه یک پین خواسته می‌شود';

  @override
  String get emberSettingsOnBootUntrustedWi =>
      'روشن — راه‌اندازی، وای‌فای نامطمئن، تغییر شبکه';

  @override
  String get emberSettingsOnDemand => 'بر اساس تقاضا';

  @override
  String get emberSettingsOnMobileData => 'روی دادهٔ موبایل';

  @override
  String get emberSettingsOnPinOrBiometrics =>
      'روشن — هنگام باز شدن برنامه پین یا زیست‌سنجی خواسته می‌شود';

  @override
  String get emberSettingsOnProblemsAreJournaled =>
      'روشن — مشکلات برای خلاصهٔ روزانه ثبت می‌شوند';

  @override
  String get emberSettingsOnTheLauncherShows =>
      'روشن — لانچر یک آیکون سادهٔ «Notes» نشان می‌دهد';

  @override
  String get emberSettingsOnWiFi => 'روی وای‌فای';

  @override
  String get emberSettingsOnePerLineName =>
      'در هر خط یکی: نام = IP. توسط DNS تونل پیش از پرسیدن از هر ریزولوری پاسخ داده می‌شود.';

  @override
  String get emberSettingsOneTapRoutingExceptions =>
      'استثناهای مسیریابی تک‌ضربه‌ای برای سرویس‌های شناخته‌شده';

  @override
  String get emberSettingsOpenTheSenpaiScanner => 'باز کردن اسکنر سنپای';

  @override
  String get emberSettingsOpenTheStrategyLab => 'باز کردن آزمایشگاه راهبرد';

  @override
  String get emberSettingsOtherDevicesMustLog =>
      'دستگاه‌های دیگر برای استفاده از تونل باید وارد شوند';

  @override
  String get emberSettingsOtherDevicesOnYour =>
      'دستگاه‌های دیگر روی وای‌فای شما می‌توانند از این تونل به‌عنوان پروکسی استفاده کنند. در اتصال بعدی اعمال می‌شود.';

  @override
  String get emberSettingsPanelLocationsExitsAnd =>
      'مکان‌ها، خروجی‌ها و اتصال پنل';

  @override
  String get emberSettingsPanelsWillSeeA => 'پنل‌ها یک دستگاه جدید می‌بینند';

  @override
  String get emberSettingsPerServiceExceptions => 'استثناهای به‌ازای هر سرویس';

  @override
  String get emberSettingsPingSweepAutoCut => 'جاروب پینگ و برش خودکار';

  @override
  String get emberSettingsPreResolveSubscriptionServers =>
      'پیش‌resolve سرورهای اشتراک';

  @override
  String emberSettingsPriorityFailover(String name) {
    return 'جایگزینی اولویتی: $name';
  }

  @override
  String get emberSettingsPrivacySync => 'حریم خصوصی و همگام‌سازی';

  @override
  String get emberSettingsProbesLabCandidatesFour =>
      'کاندیداهای آزمایشگاه را چهارتا چهارتا می‌کاود به‌جای یکی‌یکی — سریع‌تر، و هسته‌ها رقابت می‌کنند';

  @override
  String get emberSettingsProbesThePathBefore =>
      'پیش از اتصال مسیر را می‌کاود و بزرگ‌ترین MTU پاسخ‌دهنده را استفاده می‌کند';

  @override
  String emberSettingsProbesThePathBefore2(String autoMtuFound) {
    return 'پیش از اتصال مسیر را می‌کاود و بزرگ‌ترین MTU پاسخ‌دهنده را استفاده می‌کند — آخرین یافته $autoMtuFound';
  }

  @override
  String emberSettingsProblemRecordedToday(String latDigits, String value) {
    return '$latDigits مشکل$value امروز ثبت شد';
  }

  @override
  String get emberSettingsProfilesInside => 'پروفایل‌های داخل';

  @override
  String get emberSettingsProviderDnsForServers =>
      'DNS ارائه‌دهنده برای سرورها';

  @override
  String get emberSettingsQuarantineList => 'فهرست قرنطینه';

  @override
  String get emberSettingsRaceTheFallbackGroup =>
      'نقاط پایانی گروه جایگزین را موازی مسابقه بده و اولین پاسخ‌دهنده را شماره‌گیری کن';

  @override
  String emberSettingsRalysndEmberBuild(String appVersion, String latDigits) {
    return 'Ralysnd Ember $appVersion • ساخت $latDigits';
  }

  @override
  String get emberSettingsRandomizedFragmentGeometry =>
      'هندسهٔ تصادفی تکه‌بندی';

  @override
  String get emberSettingsReChecksTheExit =>
      'هنگام اتصال هر دقیقه خروجی را دوباره بررسی می‌کند و جابه‌جایی خروجی وسط نشست را ثبت می‌کند';

  @override
  String get emberSettingsReTestEveryConfig =>
      'اشتراک انتخاب‌شده را با آزمون تأخیر واقعی طبق زمان‌بندی، تا وقتی برنامه اجراست، دوباره بیازما';

  @override
  String get emberSettingsReceiveFromAnotherDevice => 'دریافت از دستگاه دیگر';

  @override
  String get emberSettingsReconnectAttempts => 'تلاش‌های اتصال مجدد';

  @override
  String get emberSettingsReconnectDelay => 'تأخیر اتصال مجدد';

  @override
  String get emberSettingsRecordEachConfigS =>
      'ترافیک هر پیکربندی را ساعتی ثبت کن، برای نمودار زیر';

  @override
  String get emberSettingsRegenerateDeviceId => 'بازسازی شناسهٔ دستگاه';

  @override
  String get emberSettingsRegionhopServerPsiphonExits =>
      'RegionHop (خروجی‌های Psiphon سرور)';

  @override
  String emberSettingsReleaseIsPublishedBut(String value) {
    return 'نسخهٔ $value منتشر شده است، اما برچسب نسخه‌اش شمارهٔ ساختی برای مقایسه با مال شما ندارد';
  }

  @override
  String get emberSettingsRequireALoginOn => 'الزام ورود روی این دستگاه';

  @override
  String get emberSettingsRequireUsernameAndPassword =>
      'الزام نام کاربری و گذرواژه';

  @override
  String get emberSettingsResidentialExitsAddAn =>
      'خروجی‌های مسکونی — یک حساب اضافه کنید';

  @override
  String get emberSettingsResilientSubscriptionDownload =>
      'دانلود تاب‌آور اشتراک';

  @override
  String emberSettingsResolutionOrder(String primaryResolver, String value) {
    return 'ترتیب resolve: $primaryResolver$value';
  }

  @override
  String get emberSettingsResolveASubscriptionS =>
      'نام سرورهای یک اشتراک را از طریق DNS تنظیم‌شده روی همان اشتراک (در ویرایشگرش) resolve کن، نه ریزولور شبکه';

  @override
  String get emberSettingsResolveThroughAdguardS =>
      'Resolve از طریق DNS پالایشگر AdGuard';

  @override
  String get emberSettingsResumeDownload => 'ادامهٔ دانلود';

  @override
  String get emberSettingsRetry => 'تلاش دوباره';

  @override
  String get emberSettingsReuseTunOnReconnect =>
      'استفادهٔ دوباره از TUN در اتصال مجدد';

  @override
  String get emberSettingsL3Bridge => 'پل L3 (وایرگارد / تیلسکیل)';

  @override
  String get emberSettingsL3BridgeOnlyWireguardTailscale =>
      'فقط وایرگارد / تیلسکیل — ترافیک TUN را در لایهٔ ۳ هدایت می‌کند، بدون هاپ SOCKS';

  @override
  String get emberSettingsRotateTlsFingerprint => 'چرخش اثر انگشت TLS';

  @override
  String get emberSettingsRoutingByNetworkType => 'مسیریابی بر اساس نوع شبکه';

  @override
  String get emberSettingsRoutingLists => 'فهرست‌های مسیریابی';

  @override
  String get emberSettingsRoutingPresetForMobile =>
      'پیش‌تنظیم مسیریابی برای شبکه‌های موبایل';

  @override
  String get emberSettingsRoutingPresetForWi =>
      'پیش‌تنظیم مسیریابی برای شبکه‌های وای‌فای';

  @override
  String emberSettingsRule(String length, String value) {
    return '$length قاعده$value';
  }

  @override
  String get emberSettingsRuleSetImport => 'وارد کردن مجموعه‌قواعد';

  @override
  String get emberSettingsRunDiscoverySeeRemembered =>
      'اجرای کشف، دیدن شبکه‌های به‌یادمانده';

  @override
  String get emberSettingsRunSniScan => 'اجرای اسکن SNI';

  @override
  String get emberSettingsSave => 'ذخیره';

  @override
  String get emberSettingsSaveCancelled => 'ذخیره لغو شد';

  @override
  String get emberSettingsSaveToFile => 'ذخیره در فایل';

  @override
  String emberSettingsSavedChain(String latDigits, String value) {
    return '$latDigits زنجیرهٔ ذخیره‌شده$value';
  }

  @override
  String get emberSettingsScanResumeImportTop =>
      'اسکن، ادامه، وارد کردن نتایج برتر';

  @override
  String get emberSettingsScheduledConfigHealthTest =>
      'آزمون سلامت زمان‌بندی‌شدهٔ پیکربندی';

  @override
  String get emberSettingsScheduledTestInterval => 'فاصلهٔ آزمون زمان‌بندی‌شده';

  @override
  String get emberSettingsScheduledTestIntervalMinutes =>
      'فاصلهٔ آزمون زمان‌بندی‌شده (دقیقه)';

  @override
  String get emberSettingsScheduledTests => 'آزمون‌های زمان‌بندی‌شده';

  @override
  String emberSettingsSecondsWithoutDownlinkBefore(
    String stallFailoverSeconds,
  ) {
    return '$stallFailoverSeconds ثانیه بدون دان‌لینک پیش از جابه‌جایی';
  }

  @override
  String get emberSettingsSelected => 'انتخاب‌شده';

  @override
  String get emberSettingsSelectedOnly => 'فقط انتخاب‌شده‌ها';

  @override
  String get emberSettingsSelfHealingBalancerPools =>
      'استخرهای متوازن‌ساز خودترمیم';

  @override
  String get emberSettingsSendThisDeviceS =>
      'هنگام واکشی اشتراک‌ها شناسهٔ پایدار این دستگاه (x-hwid) را بفرستید — برخی پنل‌ها آن را لازم دارند';

  @override
  String emberSettingsSendsMatchesTo(String outboundTag, String value) {
    return 'تطابق‌ها را به $outboundTag$value می‌فرستد';
  }

  @override
  String get emberSettingsSendsRandomDecoyPackets =>
      'درست پیش از دست‌دهی واقعی، بسته‌های فریب تصادفی روی سوکت Hysteria2 می‌فرستد تا اولین خوانش پالایشگر نویز باشد. خاموش: مانند قبل بستهٔ فریبی نیست.';

  @override
  String get emberSettingsSenpaiScanner => 'اسکنر سنپای';

  @override
  String get emberSettingsServesShadowsocksConfigsWhose =>
      'پیکربندی‌های Shadowsocksای را که پیوندشان افزونهٔ shadow-tls دارد از طریق موتور sing-box سرو می‌دهد و جبههٔ TLS اعمال می‌شود (فقط TCP — ShadowTLS نمی‌تواند UDP را رله کند). خاموش: آن پیکربندی‌ها مانند قبل بدون افزونه متصل می‌شوند.';

  @override
  String get emberSettingsServesSshConfigsThrough =>
      'پیکربندی‌های ssh:// را از طریق سایدکار سرو می‌دهد (فقط TCP). خاموش: پیکربندی SSH به زبان ساده رد می‌کند';

  @override
  String get emberSettingsServesSudokuProfilesThrough =>
      'پروفایل‌های Sudoku را از طریق موتور همراه Sudoku سرو می‌دهد. Sudoku فقط در فورک sing-box هیدیفای وجود دارد، پس روی باینری موتور خودش سوار می‌شود. خاموش: پروفایل Sudoku متصل نمی‌شود.';

  @override
  String get emberSettingsSessionDataBudget => 'بودجهٔ دادهٔ نشست';

  @override
  String get emberSettingsSetUpEncryptedBackup =>
      'تنظیم شد — پشتیبان رمزگذاری‌شده در gist خودتان';

  @override
  String get emberSettingsSetUpThePanel => 'تنظیم اتصال پنل';

  @override
  String emberSettingsSettings(String name) {
    return 'تنظیمات $name';
  }

  @override
  String emberSettingsSettingsAreKeptOnly(String saveError) {
    return 'تنظیمات فقط تا بسته شدن برنامه نگه داشته می‌شوند. ($saveError)';
  }

  @override
  String get emberSettingsSettingsNotSaving => 'تنظیمات ذخیره نمی‌شود';

  @override
  String get emberSettingsSettingsProtected => 'تنظیمات محافظت‌شده';

  @override
  String get emberSettingsSettingsRecovered => 'تنظیمات بازیابی شد';

  @override
  String get emberSettingsShadowtlsFrontingShadowsocks =>
      'جبهه‌سازی ShadowTLS (Shadowsocks)';

  @override
  String get emberSettingsShare => 'اشتراک‌گذاری';

  @override
  String get emberSettingsShareOnLocalNetwork => 'اشتراک‌گذاری در شبکهٔ محلی';

  @override
  String get emberSettingsShowLess => 'نمایش کمتر';

  @override
  String get emberSettingsShowMore => 'نمایش بیشتر';

  @override
  String get emberSettingsSidecarFaultIsolation => 'جداسازی خطای سایدکار';

  @override
  String get emberSettingsSmartDialRacing => 'مسابقهٔ شماره‌گیری هوشمند';

  @override
  String get emberSettingsSmartGroupRules => 'قواعد گروه هوشمند';

  @override
  String get emberSettingsSmartGroups => 'گروه‌های هوشمند';

  @override
  String get emberSettingsSniSpoofingRules => 'قواعد جعل SNI';

  @override
  String get emberSettingsSniSpoofingSingBox => 'جعل SNI (موتور sing-box)';

  @override
  String get emberSettingsSniffHttp => 'اسنیف HTTP';

  @override
  String get emberSettingsSniffQuic => 'اسنیف QUIC';

  @override
  String get emberSettingsSniffTls => 'اسنیف TLS';

  @override
  String get emberSettingsSniffGuard => 'محافظ شنود';

  @override
  String get emberSettingsSniffGuardCaption =>
      'اولین بستهٔ دست‌دهی TLS و QUIC را از رله‌هایی که با SNI هدایت می‌کنند پنهان می‌کند و برای هر مسیر یاد می‌گیرد کدام رله به آن نیاز دارد؛ پیش‌فرض خاموش است';

  @override
  String get emberSettingsSniffGuardRememberRelays =>
      'به‌خاطر سپردن رله‌های محافظت‌شده';

  @override
  String get emberSettingsSniffGuardRememberCaption =>
      'فهرست یادگرفته‌شدهٔ رله‌های محافظت‌شده را پس از راه‌اندازی دوباره نگه می‌دارد؛ پیش‌فرض خاموش است';

  @override
  String get emberSettingsSniffGuardMaskedSniOnly =>
      'فقط پروفایل‌های با SNI ماسک‌شده';

  @override
  String get emberSettingsSniffGuardMaskedSniOnlyCaption =>
      'محافظ فقط روی پروفایل‌هایی اعمال می‌شود که SNI آن‌ها تنظیم شده و با آدرس سرور فرق دارد؛ پیش‌فرض روشن است';

  @override
  String get emberSettingsSpeedInNotification => 'سرعت در اعلان';

  @override
  String get emberSettingsSplitLengthInBytes => 'طول تقسیم به بایت';

  @override
  String get emberSettingsSplitsTheTlsHello =>
      'سلام TLS را در دست‌دهی‌هایی که موتور sing-box خاتمه می‌دهد (TUIC و AnyTLS و Snell و Naive و پیکربندی‌های منحرف‌شده) بین تکه‌ها تقسیم می‌کند. خاموش: آن سلام‌ها مانند قبل یکپارچه سفر می‌کنند.';

  @override
  String get emberSettingsSshEngine => 'موتور SSH';

  @override
  String get emberSettingsStableTheLatestFinished =>
      'پایدار — آخرین نسخهٔ نهایی';

  @override
  String get emberSettingsStagedChecksWithThe =>
      'بررسی‌های مرحله‌ای همراه با راه‌حل اولین مرحلهٔ ناموفق';

  @override
  String get emberSettingsStallFailover => 'جایگزینی هنگام گیرکردن';

  @override
  String get emberSettingsStallFailoverWindow =>
      'پنجرهٔ جایگزینی هنگام گیرکردن';

  @override
  String get emberSettingsStallFailoverWindowSeconds =>
      'پنجرهٔ جایگزینی هنگام گیرکردن (ثانیه)';

  @override
  String get emberSettingsStallWatchdog => 'نگهبان گیرکردن';

  @override
  String get emberSettingsStopVpnWhenThe => 'توقف VPN وقتی صفحه خاموش می‌شود';

  @override
  String get emberSettingsStunNatTest => 'آزمون STUN / NAT';

  @override
  String get emberSettingsSubscriptionRefresh => 'تازه‌سازی اشتراک';

  @override
  String get emberSettingsSubscriptionRefreshesTheApp =>
      'تازه‌سازی‌های اشتراک، بررسی به‌روزرسانی برنامه و فراخوانی‌های پنل RegionHop روی تونل در حال اجرا سوار می‌شوند به‌جای شبکهٔ باز';

  @override
  String get emberSettingsSubscriptionsInside => 'اشتراک‌های داخل';

  @override
  String get emberSettingsSudokuHiddifyEngine => 'Sudoku (موتور Hiddify)';

  @override
  String get emberSettingsSweepCutThreshold => 'آستانهٔ برش جاروب';

  @override
  String get emberSettingsSweepCutThresholdSweeps =>
      'آستانهٔ برش جاروب (جاروب‌ها)';

  @override
  String get emberSettingsSweepsADelayTest =>
      'یک آزمون تأخیر را روی همهٔ پیکربندی‌ها جاروب می‌کند (ساعتی وقتی روشن است)؛ پیکربندی‌هایی که پاسخ نمی‌دهند به فهرست قرنطینه بریده می‌شوند — قابل بازیابی، هرگز حذف نمی‌شوند';

  @override
  String get emberSettingsSyncViaGithub => 'همگام‌سازی از طریق GitHub';

  @override
  String get emberSettingsGroupPingParallelism => 'موازی‌سازی پینگ گروهی';

  @override
  String get emberSettingsTestWhichEvasionStrategy =>
      'بیازمایید کدام راهبرد گریز روی این شبکه ترافیک عبور می‌دهد، برنده را به‌ازای هر شبکه به یاد بسپارید و آنجا اول آن را شماره‌گیری کنید';

  @override
  String emberSettingsText(String restoreOk, String value, String value2) {
    return '$restoreOk $value$value2';
  }

  @override
  String get emberSettingsThatIsNotAn => 'این یک URL از نوع http(s) نیست.';

  @override
  String get emberSettingsTheAssistantMayAlso =>
      'دستیار می‌تواند روی یافته‌هایش نیز عمل کند (مثلاً خروجی را عوض کند) — خاموش باشد، فقط گزارش می‌دهد';

  @override
  String get emberSettingsTheAssistantMayRun =>
      'دستیار می‌تواند عیب‌یابی فقط‌خواندنی اجرا کند (بررسی‌های DNS و TCP و TLS و خروجی)';

  @override
  String get emberSettingsTheBackupCouldNot => 'پشتیبان ساخته نشد.';

  @override
  String emberSettingsTheConnectionModeDid(String value) {
    return 'حالت اتصال تغییر نکرد: $value';
  }

  @override
  String emberSettingsTheCoreDidNot(String value) {
    return 'هسته آن تغییر را نپذیرفت: $value';
  }

  @override
  String get emberSettingsTheCoreReResolves =>
      'هسته هر نام را دوباره resolve می‌کند به‌جای سرو از کش خود';

  @override
  String get emberSettingsTheFileIsStill =>
      'فایل هنوز سر جایش است، پس Ember روی آن نمی‌نویسد — تنظیمات شما امن است، اما تغییرات تا بازشروع برنامه و خوانده شدن فایل ذخیره نمی‌شوند.';

  @override
  String get emberSettingsTheFragmentLengthAnd =>
      'طول و فاصلهٔ تکه‌بندی بالا به بازه تبدیل می‌شوند (نصف تا دو برابر)؛ هسته برای هر اتصال یک برش تازه انتخاب می‌کند. خاموش: مانند قبل مقادیر ثابت استفاده می‌شوند.';

  @override
  String get emberSettingsTheGuardianPassIs => 'گذرنامهٔ گاردین آماده است';

  @override
  String get emberSettingsTheGuidedConnectionCheck =>
      'بررسی هدایت‌شدهٔ اتصال همچنین از دو سرور STUN عمومی نشانی نگاشت‌شده را از طریق یک هستهٔ یکبارمصرف می‌پرسد و NAT را طبقه‌بندی می‌کند (مخروطی، متقارن، یا UDP مسدود)';

  @override
  String get emberSettingsTheLocalSocksAnd =>
      'پروکسی‌های محلی SOCKS و HTTP نام کاربری و گذرواژه می‌خواهند. ورود اشتراک‌گذاری LAN در بالا جدا می‌ماند.';

  @override
  String get emberSettingsTheLogsPageOffers =>
      'صفحهٔ گزارش‌ها ردیفی ارائه می‌دهد که گزارش مشکل (هرگز گزارش خام نه) را روی این شبکه پشت یک کد QR یکبارمصرف سرو می‌دهد، فقط تا وقتی دیالوگش باز است';

  @override
  String get emberSettingsTheNotificationSettingDid => 'تنظیم اعلان تغییر نکرد';

  @override
  String get emberSettingsThePassCouldNot => 'گذرنامه گرفته نشد';

  @override
  String emberSettingsTheRuleSetCould(String value) {
    return 'مجموعه‌قواعد وارد نشد: $value';
  }

  @override
  String emberSettingsTheRuleSetServer(String statusCode) {
    return 'سرور مجموعه‌قواعد با HTTP $statusCode پاسخ داد.';
  }

  @override
  String get emberSettingsTheWarpPageOffers =>
      'صفحهٔ WARP یک دکمهٔ شروع سریع ارائه می‌دهد که هر دو شیار WARP را ثبت می‌کند، نقاط پایانی‌شان را اسکن می‌کند و برنده‌ها را یکجا سنجاق می‌کند';

  @override
  String emberSettingsTheseSectionsCouldNot(String restoreOk, String value) {
    return '$restoreOk این بخش‌ها اعمال نشدند: $value.';
  }

  @override
  String get emberSettingsThisGroupConnectsIn =>
      'این گروه به ترتیب فهرست متصل می‌شود — اولین عضو فهرست‌شده که متصل شود استفاده می‌شود — و یک نشست در حال اجرا وقتی عضوی زودتر بهبود یافت به آن برمی‌گردد';

  @override
  String get emberSettingsTlsFragmentationSingBox =>
      'تکه‌بندی TLS (موتور sing-box)';

  @override
  String get emberSettingsTodayu2019sProblemReport => 'گزارش مشکلات امروز';

  @override
  String get emberSettingsTrafficChart => 'نمودار ترافیک';

  @override
  String get emberSettingsTrafficGroups => 'ترافیک و گروه‌ها';

  @override
  String get emberSettingsTrafficHistory => 'تاریخچهٔ ترافیک';

  @override
  String get emberSettingsTransferToAnotherDevice => 'انتقال به دستگاه دیگر';

  @override
  String get emberSettingsTriesBeforeGivingUp =>
      'تلاش‌ها پیش از تسلیم و انتظار برای شما';

  @override
  String get emberSettingsTunnelBridge => 'پل تونل';

  @override
  String get emberSettingsTunnelMtu => 'MTU تونل';

  @override
  String get emberSettingsUdpNotice => 'اطلاعیهٔ UDP';

  @override
  String get emberSettingsUnnamedRule => 'قاعدهٔ بدون نام';

  @override
  String get emberSettingsUpdateChannel => 'کانال به‌روزرسانی';

  @override
  String get emberSettingsUseADifferentRouting =>
      'روی وای‌فای و دادهٔ موبایل از پیش‌تنظیم مسیریابی متفاوت استفاده کن';

  @override
  String get emberSettingsUseAllPeersOf =>
      'استفاده از همهٔ همتاهای یک پیکربندی WireGuard';

  @override
  String get emberSettingsUsedOnlyWhenThe =>
      'فقط وقتی استفاده می‌شود که ریزولور اصلی ناموفق شود';

  @override
  String get emberSettingsV4Only => 'فقط V4';

  @override
  String get emberSettingsV6First => 'ابتدا V6';

  @override
  String get emberSettingsV6Only => 'فقط V6';

  @override
  String get emberSettingsVisualRuleBuilder => 'سازندهٔ دیداری قواعد';

  @override
  String get emberSettingsVisualRules => 'قواعد دیداری';

  @override
  String get emberSettingsWaitBetweenTheDrop => 'انتظار بین افتادن و تلاش بعدی';

  @override
  String get emberSettingsWarmLatencyTest => 'آزمون تأخیر گرم';

  @override
  String get emberSettingsWarnWhenAnApp =>
      'وقتی برنامه‌ای انتخاب شد که نمی‌تواند از UDP تونل استفاده کند، هشدار بده';

  @override
  String get emberSettingsWarpDeepSearch => 'جستجوی عمیق WARP';

  @override
  String get emberSettingsWarpPerNetworkLearning =>
      'یادگیری WARP به‌ازای هر شبکه';

  @override
  String get emberSettingsWarpQuickStart => 'شروع سریع WARP';

  @override
  String get emberSettingsWhatEachConfigMoved =>
      'هر پیکربندی چه جابه‌جا کرد، ساعتی';

  @override
  String get emberSettingsWhatNeverTravelsIn =>
      'آنچه هرگز در این پشتیبان سفر نمی‌کند: نام‌های کاربری و گذرواژه‌های OpenVPN (در خزانهٔ خود این دستگاه می‌مانند)، حساب Mozilla و گذرنامه و تنظیمات هسته، هویت Aether و نتایج اسکن، فهرست سرور Lantern، پروفایل OpenVPN انتخاب‌شده، تاریخچهٔ ترافیک، گزارش باتری و توکن GitHub.';

  @override
  String get emberSettingsWhatTheOutsideWorld =>
      'دنیای بیرون هنگام اتصال شما چه می‌بیند';

  @override
  String get emberSettingsWhenAConfFile =>
      'وقتی یک فایل .conf چند همتا دارد، با همهٔ همتاهای آن متصل شو';

  @override
  String get emberSettingsWhenAMozillaSign =>
      'وقتی ورود Mozilla رد شد، در صفحهٔ خطا ورود با مرورگر را پیشنهاد بده';

  @override
  String get emberSettingsWhenNothingHasProven =>
      'وقتی هنوز هیچ چیز روی این شبکه خود را ثابت نکرده است، یک اتصال ابتدا تا چهار روش اتصال (شکل‌ها و کاندیداهای آزمایشگاه) را از طریق هسته‌های آزمون مسابقه می‌دهد و اولین پاسخ‌دهنده و پایدار را شماره‌گیری می‌کند؛ روش‌های Zapret و سایدکار هرگز مسابقه نمی‌دهند';

  @override
  String get emberSettingsWhichPacketsToSplit => 'کدام بسته‌ها تقسیم شوند';

  @override
  String get emberSettingsWhileOnADropped =>
      'وقتی روشن است، تونل افتاده یا ناموفق همهٔ ترافیک را مسدود می‌کند تا دوباره متصل شود یا شما قطع کنید. همهٔ موتورها را پوشش می‌دهد: V2Ray/WARP و Psiphon و Lantern و OpenVPN و Mozilla و AmneziaWG و URnetwork.';

  @override
  String get emberSettingsWhitelistSniScan => 'اسکن SNI فهرست سفید';

  @override
  String get emberSettingsYourOwnJsonMerged =>
      'JSON خودتان، در انتها در پیکربندی تونل ادغام می‌شود. نگاشت‌ها ادغام، فهرست‌ها افزوده و مقادیر دیگر جایگزین می‌شوند. در اتصال بعدی اعمال می‌شود.';

  @override
  String get emberSettingsYourOwnServeru2019sPsiphon =>
      'خروجی‌های Psiphon سرور خودتان، مدیریت‌شده از پنل آن و قابل دسترسی از طریق رله‌های احراز‌شده روی همان دستگاه. خاموش: برنامه هرگز با پنل تماس نمی‌گیرد.';

  @override
  String get emberSettingsYourSettingsFileCould =>
      'فایل تنظیمات شما خوانده نشد';

  @override
  String get emberSettingsYourSettingsFileWas =>
      'فایل تنظیمات شما آسیب دیده بود';

  @override
  String get emberShellAccount => 'حساب';

  @override
  String get emberShellActiveConfig => 'پیکربندی فعال';

  @override
  String get emberShellAnActionQueuedBehind =>
      'یک اقدام در صف پشت قفل رد شد — پیکربندی‌ای که باز کردید اولویت دارد.';

  @override
  String get emberShellBack => 'بازگشت';

  @override
  String get emberShellBestAvailable => 'بهترین گزینهٔ موجود';

  @override
  String get emberShellBootstrapFailed => 'راه‌اندازی ناموفق بود';

  @override
  String get emberShellCancel => 'لغو';

  @override
  String get emberShellConnectedNotAnswering => 'متصل — پاسخ نمی‌دهد';

  @override
  String emberShellConnectedVia(String value) {
    return 'متصل شد از طریق $value';
  }

  @override
  String get emberShellEngineSwitchRestartsTunnel =>
      'تعویض موتور یک راه‌اندازی کامل است — تونل فعلی متوقف می‌شود و موتور جدید از ابتدا وصل می‌شود.';

  @override
  String get emberShellConnectedViaLantern => 'متصل شد از طریق Lantern';

  @override
  String get emberShellConnectedViaOpenvpn => 'متصل شد از طریق OpenVPN';

  @override
  String get emberShellConnectedViaPsiphon => 'متصل شد از طریق Psiphon';

  @override
  String get emberShellConnectedViaUrnetwork => 'متصل شد از طریق URnetwork';

  @override
  String get emberShellCouldNotDownloadThat =>
      'دانلود آن پروفایل OpenVPN ممکن نشد';

  @override
  String emberShellDataBudgetOfMb(String fmtBytes, String latDigits) {
    return 'بودجهٔ داده: $fmtBytes از $latDigits مگابایت در این نشست مصرف شده است';
  }

  @override
  String get emberShellDataBudgetReachedDisconnecting =>
      'بودجهٔ داده به پایان رسید — در حال قطع اتصال.';

  @override
  String get emberShellEmber => 'EMBER';

  @override
  String get emberShellEmergencyConnect => 'اتصال اضطراری';

  @override
  String get emberShellEmergencyConnectNeedsEvery =>
      'اتصال اضطراری نیاز دارد همهٔ موتورها خاموش باشند — ابتدا موتور در حال اجرا را قطع کنید.';

  @override
  String emberShellExit(String regionName) {
    return 'خروجی • $regionName';
  }

  @override
  String emberShellExit2(String value) {
    return 'خروجی • $value';
  }

  @override
  String get emberShellExitIp => 'IP خروجی';

  @override
  String get emberShellExitRegion => 'منطقهٔ خروجی';

  @override
  String emberShellFallbackChainConnectedVia(String _engineLabel) {
    return 'زنجیرهٔ جایگزین: از طریق $_engineLabel متصل شد';
  }

  @override
  String get emberShellFallbackChainEveryEngine =>
      'زنجیرهٔ جایگزین: همهٔ موتورها روی این شبکه ناموفق بودند';

  @override
  String emberShellFallbackChainTryingOf(
    String _engineLabel,
    String latDigits,
    String latDigits2,
    String value,
  ) {
    return 'زنجیرهٔ جایگزین: در حال تلاش $_engineLabel ($latDigits از $latDigits2) — $value';
  }

  @override
  String get emberShellHomeIran => 'خانه • IRAN';

  @override
  String get emberShellImportedProfile => 'پروفایل واردشده';

  @override
  String emberShellLastTestMs(String latDigits, String value) {
    return 'آخرین آزمون ${latDigits}ms • $value';
  }

  @override
  String emberShellLatencyMsMozilla(String latDigits) {
    return 'تأخیر ${latDigits}ms • MOZILLA';
  }

  @override
  String emberShellMasque(String value) {
    return 'MASQUE • $value';
  }

  @override
  String get emberShellMozillaPassRefreshedBefore =>
      'گذرنامهٔ Mozilla پیش از اتصال تازه شد — گذرنامهٔ ذخیره‌شده نزدیک به انقضا بود.';

  @override
  String get emberShellNoEngineConnectedCheck =>
      'هیچ موتوری متصل نشد — پیکربندی‌ها و شبکه را بررسی کنید.';

  @override
  String get emberShellNoInternetConnection => 'اتصال اینترنت وجود ندارد';

  @override
  String get emberShellNoOtherServerIn => 'سرور دیگری در این گروه نیست';

  @override
  String get emberShellNoPeerOfThis =>
      'هیچ همتای این پیکربندی ترافیکی عبور نداد';

  @override
  String get emberShellNotConnected => 'متصل نیست';

  @override
  String get emberShellNotProtected => 'محافظت‌نشده';

  @override
  String get emberShellOk => 'باشه';

  @override
  String get emberShellPause => 'توقف';

  @override
  String get emberShellPauseConnection => 'توقف اتصال';

  @override
  String get emberShellPauseFor15Minutes => 'توقف برای 15 دقیقه';

  @override
  String get emberShellPauseFor1Hour => 'توقف برای 1 ساعت';

  @override
  String get emberShellPauseFor30Minutes => 'توقف برای 30 دقیقه';

  @override
  String get emberShellPauseFor5Minutes => 'توقف برای 5 دقیقه';

  @override
  String emberShellPausedResumesIn(String _pauseCountdown) {
    return 'متوقف · ازسرگیری در $_pauseCountdown';
  }

  @override
  String get emberShellPossibleInterference => 'تداخل احتمالی';

  @override
  String get emberShellResumeNow => 'هم‌اکنون ازسر بگیر';

  @override
  String get emberShellSelectAWireguardConfig =>
      'ابتدا یک پیکربندی WireGuard انتخاب کنید';

  @override
  String get emberShellServerSwitchingIsNot =>
      'تعویض سرور برای این نشست در دسترس نیست';

  @override
  String get emberShellSshIsOffEnable =>
      'SSH خاموش است — برای اتصال این پروفایل، آن را در تنظیمات روشن کنید.';

  @override
  String get emberShellSudokuIsOffEnable =>
      'Sudoku خاموش است — برای اتصال این پروفایل، آن را در تنظیمات روشن کنید.';

  @override
  String get emberShellThatLinkIsNot => 'آن پیوند، پیوند پروفایل OpenVPN نیست';

  @override
  String emberShellTheDataBudgetCannot(String value) {
    return 'بودجهٔ داده روی $value قابل اندازه‌گیری نیست — سقف برای این نشست اعمال نمی‌شود.';
  }

  @override
  String get emberShellTheZapretDesyncProxy =>
      'پروکسی desync زاپرت نتوانست شروع شود — این اتصال به آن نیاز دارد (یک راهبرد آزمایشگاه DPI روی این شبکه برنده شده است).';

  @override
  String get emberShellThisConfigIsQuarantined =>
      'این پیکربندی قرنطینه شده است — برای اتصال دوباره، آن را از فهرست قرنطینه در تنظیمات بازیابی کنید.';

  @override
  String get emberShellThisConfigUsesThe =>
      'این پیکربندی از درگاه شبکه به‌عنوان نشانی سرور استفاده می‌کند، اما این شبکه درگاه پیش‌فرض ندارد.';

  @override
  String get emberShellThisFailureLooksLike =>
      'این خطا شبیه مسدودسازی است — شاید موتور دیگری عبور کند.';

  @override
  String emberShellTryingPsiphonIsSkipped(String value) {
    return 'در حال تلاش $value…\nPsiphon رد شد — کار اتصال آن متوقف است.';
  }

  @override
  String emberShellUnknownMode(String mode) {
    return 'حالت ناشناخته $mode';
  }

  @override
  String get emberShellDisconnect => 'قطع اتصال';

  @override
  String get emberSettingsAnAutomaticReconnectReuses =>
      'اتصال خودکار مجدد از رابط تونل دوباره استفاده می‌کند به‌جای فروپاشی و ساختن یک رابط تازه';

  @override
  String get emberSettingsDirectAll => 'مستقیم همه';

  @override
  String get emberSettingsParallelMethodRacing => 'مسابقهٔ موازی روش‌ها';

  @override
  String get emberSettingsWarpAndMasqueConnects =>
      'اتصال‌های WARP و MASQUE به یاد می‌سپارند کدام پارامترها روی هر شبکه کار کردند و آنجا اول آن‌ها را امتحان می‌کنند. خاموش: هر اتصال مانند قبل از تنظیمات ذخیره‌شده شروع می‌شود.';

  @override
  String get emberSettingsWhenAWarpOr =>
      'وقتی جستجوی WARP یا MASQUE نقطهٔ پایانی کارایی نیافت، یک جستجوی طولانی‌تر و عمیق‌تر پیشنهاد بده. خاموش: جستجوی ناموفق فقط شکست را گزارش می‌دهد.';

  @override
  String get emberSettingsWhenTheDownlinkStops =>
      'وقتی دان‌لینک از حرکت ایستاد، نشست را به پیکربندی بعدی در گروهش منتقل کن به‌جای فقط تغییر شکل';

  @override
  String get emberSettingsDnsDoqSuffix =>
      ' • DoQ خروجی محلی است: پرس‌وجوهایش مستقیم از دستگاه خارج می‌شوند، نه از طریق تونل';

  @override
  String get emberSettingsDnsCryptSuffix =>
      ' • DNSCrypt از طریق dnscrypt-proxy محلی برنامه (127.0.0.1:20530) اجرا می‌شود؛ فهرست ریزولور امضاشده‌اش در اولین استفاده دانلود می‌شود';

  @override
  String get emberSettingsDnsProviderSuffix =>
      ' • نام سرورها از طریق DNS ارائه‌دهنده resolve می‌شوند، هرگز از محلی نه';

  @override
  String emberSettingsDnsGroupPrefix(String members) {
    return ' → گروه: $members';
  }

  @override
  String emberSettingsSkippedRules(String count, String list) {
    return '\n\n$count قاعده رد شد:\n$list';
  }

  @override
  String get emberHomeAnUnderlayTunnel => 'یک تونل لایهٔ زیرین';

  @override
  String emberHomeQualityLine(
    String value,
    String value2,
    String value3,
    String value4,
    String _cachedAgeSuffix,
  ) {
    return '$value · $value2 $value3 · $value4 — بر اساس ipwho.is$_cachedAgeSuffix';
  }

  @override
  String emberSettingsDamagedSkippedFull(
    String restoreOk,
    String skipped,
    String value,
    String value2,
    String value3,
  ) {
    return '$restoreOk $skipped $value آسیب‌دیده رد شد.$value2$value3';
  }

  @override
  String get emberSettingsEntryWas => 'ورودی';

  @override
  String get emberSettingsEntriesWere => 'ورودی‌ها';

  @override
  String get emberSettingsOffSuffix => ' · خاموش';

  @override
  String emberSettingsDownloadWithSize(String fmtBytes) {
    return 'دانلود ($fmtBytes)';
  }

  @override
  String get emberShellThisEngine => 'این موتور';

  @override
  String emberSettingsSectionsNotApplied(String value) {
    return 'این بخش‌ها اعمال نشدند: $value.';
  }

  @override
  String get emberProfileEditor64HexCharactersPer =>
      '64 نویسهٔ هگز برای هر پین، برای چندتا با کاما جدا — گواهی سرور باید با یکی تطابق کند';

  @override
  String get emberProfileEditorARequestByName =>
      'یک درخواست با نام از این پیکربندی عبور کرد — DNS آن داخل تونل resolve می‌شود.';

  @override
  String get emberProfileEditorAWireguardConfigNeeds =>
      'پیکربندی WireGuard به کلید خصوصی، کلید عمومی همتا و نقطهٔ پایانی همتا نیاز دارد.';

  @override
  String get emberProfileEditorAddressMode => 'حالت نشانی';

  @override
  String get emberProfileEditorAddressTheCurrentNetwork =>
      'نشانی: درگاه کنونی شبکه استفاده می‌شود، با پورت این پروفایل در زیر. هشدار: اگر این پروفایل نام کاربری و گذرواژهٔ SOCKS دارد، آن‌ها به آن هاست درگاه فرستاده می‌شوند — این حالت را فقط روی شبکه‌هایی که اعتماد دارید استفاده کنید.';

  @override
  String get emberProfileEditorAeadMethod => 'روش AEAD';

  @override
  String get emberProfileEditorAllowUnencrypted => 'اجازهٔ بدون رمزگذاری';

  @override
  String get emberProfileEditorAllowedIpsApplied => 'IPهای مجاز (اعمال‌شده)';

  @override
  String get emberProfileEditorAlterId => 'Alter ID';

  @override
  String get emberProfileEditorAlterId0None => 'Alter ID (0 = هیچ)';

  @override
  String get emberProfileEditorAnytlsConnectsThroughThe =>
      'AnyTLS از طریق موتور sing-box داخلی برنامه متصل می‌شود.';

  @override
  String get emberProfileEditorAuthKey => 'کلید احراز';

  @override
  String get emberProfileEditorAuthorityEmptyServerName =>
      'Authority (خالی = نام سرور)';

  @override
  String get emberProfileEditorBbrAggressive => 'BBR — تهاجمی';

  @override
  String get emberProfileEditorBbrConservative => 'BBR — محافظه‌کار';

  @override
  String get emberProfileEditorBbrStandard => 'BBR — استاندارد';

  @override
  String get emberProfileEditorCertificateCheckCannotBe =>
      'بررسی گواهی را نمی‌توان رد کرد — هسته آن گزینه را حذف کرده است. برای اعتماد به یک گواهی خاص، پین SHA-256 آن را در بالا تنظیم کنید.';

  @override
  String get emberProfileEditorCertificatePinMustBe =>
      'پین گواهی باید یک یا چند هش SHA-256 باشد (هر کدام 64 نویسهٔ هگز، برای چندتا با کاما جدا شود) — اصلاحش کنید یا فیلد را خالی کنید.';

  @override
  String get emberProfileEditorCertificatePinSha256 =>
      'پین گواهی (SHA-256؛ خالی = خاموش)';

  @override
  String get emberProfileEditorCheckDns => 'بررسی DNS';

  @override
  String get emberProfileEditorCipherAutoDefault => 'رمز (auto = پیش‌فرض)';

  @override
  String get emberProfileEditorCipherSuites => 'سوئیت‌های رمز';

  @override
  String get emberProfileEditorCipherSuitesIanaNames =>
      'سوئیت‌های رمز (نام‌های IANA، با دونقطه جدا)';

  @override
  String get emberProfileEditorConfigValidationUnavailable =>
      'اعتبارسنجی پیکربندی در دسترس نیست';

  @override
  String get emberProfileEditorCongestionControl => 'کنترل ازدحام';

  @override
  String get emberProfileEditorConnectedViaThisNode =>
      'از طریق این گره متصل شد';

  @override
  String emberProfileEditorCoreRejectedTheShaped(String rejection) {
    return 'هسته پیکربندی شکل‌داده‌شده را رد کرد: $rejection';
  }

  @override
  String get emberProfileEditorCustomTableAdvanced => 'جدول سفارشی (پیشرفته)';

  @override
  String get emberProfileEditorDefaultBbrStandard => 'پیش‌فرض (BBR استاندارد)';

  @override
  String get emberProfileEditorDefaultChacha20Poly1305 =>
      'پیش‌فرض (chacha20-poly1305)';

  @override
  String get emberProfileEditorDefaultLegacy => 'پیش‌فرض (قدیمی)';

  @override
  String get emberProfileEditorDefaultOn => 'پیش‌فرض (روشن)';

  @override
  String get emberProfileEditorDefaultPreferEntropy =>
      'پیش‌فرض (prefer_entropy)';

  @override
  String get emberProfileEditorDialModeAppendsOne =>
      'حالت شماره‌گیری به هر نوشتن پیشتاز یک بایت فوری اضافه می‌کند (oob.<byte>,…؛ «_» آن نوشتن را دست‌نخورده می‌گذارد). هر دو فیلد پیش از ذخیره توسط هسته بررسی می‌شوند.';

  @override
  String get emberProfileEditorDialModeExactText =>
      'حالت شماره‌گیری (متن دقیق)';

  @override
  String get emberProfileEditorDnsServers => 'سرورهای DNS';

  @override
  String get emberProfileEditorDnsStoredWithThe =>
      'DNS (با پیکربندی ذخیره‌شده)';

  @override
  String get emberProfileEditorDownloadSpeed => 'سرعت دانلود';

  @override
  String get emberProfileEditorEchConfigListFrom =>
      'فهرست پیکربندی ECH (از پارامتر ech پیوند)';

  @override
  String get emberProfileEditorEchConfigListHides =>
      'فهرست پیکربندی ECH (SNI را پنهان می‌کند؛ خالی = خاموش)';

  @override
  String get emberProfileEditorEchEncryptedClienthello =>
      'ECH (ClientHello رمزگذاری‌شده)';

  @override
  String get emberProfileEditorEffectiveJson => 'JSON مؤثر';

  @override
  String get emberProfileEditorEmptyUsernameAndPassword =>
      'نام کاربری و گذرواژهٔ خالی = بدون احراز هویت.';

  @override
  String get emberProfileEditorExceptionJ1J3Are =>
      'استثنا: J1 تا J3 اعمال نمی‌شوند — این موتور از آن‌ها پشتیبانی نمی‌کند. در پروفایل نگه داشته می‌شوند و هنگام خروجی بازنویسی می‌شوند (مشتری‌های دیگر می‌توانند از آن‌ها استفاده کنند)، اما پروفایلی که تنها مقادیر AmneziaWG آن J1 تا J3 باشد به‌صورت WireGuard ساده متصل می‌شود.';

  @override
  String get emberProfileEditorFallbackEndpointsHostPort =>
      'نقاط پایانی جایگزین (host:port، با کاما جدا)';

  @override
  String get emberProfileEditorFinalmaskJson => 'Finalmask (JSON)';

  @override
  String get emberProfileEditorFinalmaskTransportsMkcp =>
      'انتقال‌های FinalMask (mKCP)';

  @override
  String get emberProfileEditorFingerprintUtls => 'اثر انگشت (uTLS)';

  @override
  String get emberProfileEditorFixedAddress => 'نشانی ثابت';

  @override
  String get emberProfileEditorFromThisConfigu2019sGenerated =>
      'از پیکربندی هستهٔ تولیدشدهٔ این پیکربندی — آنچه هسته به ترتیب استفاده می‌کند.';

  @override
  String get emberProfileEditorH1InitPacketMagic =>
      'H1 — هدر جادویی بستهٔ آغاز';

  @override
  String get emberProfileEditorH2ResponsePacketMagic =>
      'H2 — هدر جادویی بستهٔ پاسخ';

  @override
  String get emberProfileEditorH3UnderloadPacketMagic =>
      'H3 — هدر جادویی بستهٔ زیربار';

  @override
  String get emberProfileEditorH4TransportPacketMagic =>
      'H4 — هدر جادویی بستهٔ انتقال';

  @override
  String get emberProfileEditorHostKeyPinSha256 => 'پین کلید هاست (SHA256:…)';

  @override
  String get emberProfileEditorHowTheQuicHandshake =>
      'دست‌دهی QUIC چگونه پیوند را به اشتراک می‌گذارد. محافظه‌کار روی دادهٔ موبایل پراتلاف پایدارتر است؛ تهاجمی روی پیوندهای تمیز سخت‌تر فشار می‌آورد؛ Reno پیش‌فرض سادهٔ انتقال است.';

  @override
  String get emberProfileEditorHttpCamouflage => 'استتار HTTP';

  @override
  String get emberProfileEditorHttpMask => 'ماسک HTTP';

  @override
  String get emberProfileEditorI1SignaturePacketBefore =>
      'I1 — بستهٔ امضا پیش از دست‌دهی';

  @override
  String get emberProfileEditorI2SignaturePacketResponse =>
      'I2 — بستهٔ امضا (سمت پاسخ)';

  @override
  String get emberProfileEditorI3SignaturePacketUnderload =>
      'I3 — بستهٔ امضا (زیربار)';

  @override
  String get emberProfileEditorI4SignaturePacketTransport =>
      'I4 — بستهٔ امضا (انتقال)';

  @override
  String get emberProfileEditorI5SignaturePacketExtra =>
      'I5 — بستهٔ امضا (اضافی)';

  @override
  String emberProfileEditorIsRequired(String label) {
    return '$label الزامی است.';
  }

  @override
  String get emberProfileEditorJ1ControlledJunkPacket =>
      'J1 — بستهٔ زائد کنترل‌شده';

  @override
  String get emberProfileEditorJ2ControlledJunkPacket =>
      'J2 — بستهٔ زائد کنترل‌شده';

  @override
  String get emberProfileEditorJ3ControlledJunkPacket =>
      'J3 — بستهٔ زائد کنترل‌شده';

  @override
  String get emberProfileEditorJcJunkPacketsBefore =>
      'Jc — بسته‌های زائد پیش از دست‌دهی';

  @override
  String get emberProfileEditorJmaxLargestJunkPacket =>
      'Jmax — بزرگ‌ترین بستهٔ زائد (بایت)';

  @override
  String get emberProfileEditorJminSmallestJunkPacket =>
      'Jmin — کوچک‌ترین بستهٔ زائد (بایت)';

  @override
  String get emberProfileEditorKeyPassphrase => 'عبارت عبور کلید';

  @override
  String get emberProfileEditorKeyPasswordOrKeypair =>
      'کلید (گذرواژه یا جفت‌کلید)';

  @override
  String get emberProfileEditorLeaveSniEmptyTo =>
      'SNI را خالی بگذارید تا از نشانی سرور استفاده شود. اتصال ذاتاً HTTPS-شکل است.';

  @override
  String get emberProfileEditorMaskHost => 'هاست ماسک';

  @override
  String get emberProfileEditorMaskMode => 'حالت ماسک';

  @override
  String get emberProfileEditorMaskPathRoot => 'ریشهٔ مسیر ماسک';

  @override
  String get emberProfileEditorMergePreset => 'پیش‌تنظیم ادغام';

  @override
  String get emberProfileEditorMixedCaseSni => 'SNI با حروف مخلوط';

  @override
  String get emberProfileEditorMlkem768x25519plusNative0rttFrom =>
      'mlkem768x25519plus.native.0rtt.… — از پیوند؛ خالی = هیچ';

  @override
  String emberProfileEditorMustBeAWhole(String label) {
    return '$label باید یک عدد صحیح باشد.';
  }

  @override
  String emberProfileEditorMustBeBetweenAnd(
    String label,
    String min,
    String max,
  ) {
    return '$label باید بین $min و $max باشد.';
  }

  @override
  String get emberProfileEditorMuxThisConfig => 'Mux (این پیکربندی)';

  @override
  String get emberProfileEditorNaiveproxyViaSingBox =>
      'NaiveProxy (از طریق sing-box)';

  @override
  String get emberProfileEditorNetworkGateway => 'درگاه شبکه';

  @override
  String get emberProfileEditorNoEncryptionThisConnection =>
      'بدون رمزگذاری: این اتصال برای شبکه قابل مشاهده است — هر کسی در مسیر می‌تواند آن را بخواند. هستهٔ پچ‌شده چنین پروفایل‌هایی را فقط به این دلیل می‌پذیرد که برخی سرورها هنوز از آن‌ها استفاده می‌کنند.';

  @override
  String get emberProfileEditorNoServerIsNeeded =>
      'به سرور نیازی نیست: کلید این دستگاه را به tailnet شما می‌پیوندد و تونل از گره خروجی‌ای که در Tailscale انتخاب می‌کنید خارج می‌شود. کلید با پروفایل ذخیره می‌شود.';

  @override
  String get emberProfileEditorNoneInTheGenerated =>
      'هیچ‌کدام در پیکربندی تولیدشده نیست.';

  @override
  String get emberProfileEditorNotTested => 'آزموده نشده';

  @override
  String get emberProfileEditorObfsHost => 'هاست Obfs';

  @override
  String get emberProfileEditorOffForThisConfig => 'خاموش برای این پیکربندی';

  @override
  String get emberProfileEditorOnForThisConfig => 'روشن برای این پیکربندی';

  @override
  String get emberProfileEditorOpenconnectViaSingBox =>
      'OpenConnect (از طریق sing-box)';

  @override
  String get emberProfileEditorPacketUp => 'بسته بالا';

  @override
  String get emberProfileEditorPaddingMaxEmpty30 =>
      'بیشینهٔ بالشتک (خالی = 30)';

  @override
  String get emberProfileEditorPaddingMinEmpty10 => 'کمینهٔ بالشتک (خالی = 10)';

  @override
  String get emberProfileEditorPatchedCore => 'هستهٔ پچ‌شده';

  @override
  String emberProfileEditorPerServerPingThrough(
    String value,
    String two,
    String two2,
    String two3,
    String two4,
  ) {
    return 'پینگ به‌ازای هر سرور از طریق این پیکربندی · آزموده شد $value-$two-$two2 $two3:$two4';
  }

  @override
  String get emberProfileEditorPinCurrentCertificate =>
      'سنجاق کردن گواهی کنونی';

  @override
  String get emberProfileEditorPortMustBeBetween =>
      'پورت باید بین 1 و 65535 باشد.';

  @override
  String get emberProfileEditorPqVerifyKeyPqv =>
      'کلید تأیید PQ (pqv؛ خالی = خاموش)';

  @override
  String get emberProfileEditorPrivateKeyPem => 'کلید خصوصی (PEM)';

  @override
  String get emberProfileEditorPureDownlink => 'فقط دان‌لینک';

  @override
  String get emberProfileEditorQuicKey => 'کلید QUIC';

  @override
  String get emberProfileEditorQuicSecurityNoneAes =>
      'امنیت QUIC (none / aes-128-gcm / chacha20-poly1305)';

  @override
  String get emberProfileEditorRunSpeedTest => 'اجرای آزمون سرعت';

  @override
  String get emberProfileEditorS1HandshakeInitPadding =>
      'S1 — بالشتک آغاز دست‌دهی (بایت)';

  @override
  String get emberProfileEditorS2HandshakeResponsePadding =>
      'S2 — بالشتک پاسخ دست‌دهی (بایت)';

  @override
  String get emberProfileEditorS3CookieReplyPadding =>
      'S3 — بالشتک پاسخ کوکی (بایت)';

  @override
  String get emberProfileEditorS4DataPacketPadding =>
      'S4 — بالشتک بستهٔ داده (بایت)';

  @override
  String get emberProfileEditorSaveTheNodeTo => 'گره را ذخیره کنید تا متصل شود';

  @override
  String get emberProfileEditorSelectedNotConnected => 'انتخاب‌شده — متصل نیست';

  @override
  String get emberProfileEditorServedByTheBundled =>
      'توسط مشتری همراه Mieru سرو می‌شود. نام کاربری و گذرواژه در بخش پایهٔ بالا هستند.';

  @override
  String get emberProfileEditorServedByTheBundled2 =>
      'توسط موتور همراه Sudoku (فورک sing-box هیدیفای) سرو می‌شود وقتی کلید Sudoku در تنظیمات روشن است. کلید در بخش پایهٔ بالا است.';

  @override
  String emberProfileEditorServerNameYourLabel(String name) {
    return 'نام سرور: $name — برچسب شما در تازه‌سازی‌های اشتراک باقی می‌ماند.';
  }

  @override
  String get emberProfileEditorShapedConfigsAreChecked =>
      'پیکربندی‌های شکل‌داده‌شده پیش از ذخیره توسط هسته بررسی می‌شوند.';

  @override
  String get emberProfileEditorShareAsQrLink =>
      'اشتراک‌گذاری به‌صورت QR / پیوند';

  @override
  String get emberProfileEditorSnellVersion => 'نسخهٔ Snell';

  @override
  String get emberProfileEditorSnellViaSingBox => 'Snell (از طریق sing-box)';

  @override
  String get emberProfileEditorSshTunnelsTcpOnly =>
      'SSH فقط TCP را تونل می‌کند — ترافیک UDP عبور داده نمی‌شود. یک گذرواژه یا کلید خصوصی الزامی است؛ پین کلید هاست اختیاری اما توصیه‌شده است.';

  @override
  String get emberProfileEditorSshViaSingBox => 'SSH (از طریق sing-box)';

  @override
  String get emberProfileEditorStreamOne => 'جریان یک';

  @override
  String get emberProfileEditorStreamUp => 'جریان بالا';

  @override
  String get emberProfileEditorTableType => 'نوع جدول';

  @override
  String get emberProfileEditorTailscaleViaSingBox =>
      'Tailscale (از طریق sing-box)';

  @override
  String get emberProfileEditorTcpHeaderType => 'نوع هدر TCP';

  @override
  String get emberProfileEditorTcpNoisePackets => 'بسته‌های نویز TCP';

  @override
  String get emberProfileEditorTestDns => 'آزمون DNS';

  @override
  String get emberProfileEditorTestThisNode => 'آزمون این گره';

  @override
  String emberProfileEditorTheCheckDidNot(String error) {
    return 'بررسی کامل نشد: $error';
  }

  @override
  String get emberProfileEditorTheCheckSendsOne =>
      'بررسی یک درخواست با نام از طریق یک هستهٔ آزمایشی این پیکربندی می‌فرستد. آزمون کامل نشت برای پیکربندی متصل در تنظیمات است.';

  @override
  String get emberProfileEditorTheCoreRejectedThis =>
      'هسته این پیکربندی را رد کرد — جزئیات شکل‌دهی در گزارش عیب‌یابی است.';

  @override
  String get emberProfileEditorTheDnsAboveTravels =>
      'DNS بالا با این پیکربندی سفر می‌کند؛ خود تونل از DNS تنظیمات استفاده می‌کند.';

  @override
  String get emberProfileEditorTheFinalmaskMustBe =>
      'finalmask باید یک شیء JSON باشد.';

  @override
  String get emberProfileEditorTheServerAndPort =>
      'سرور و پورت در بخش پایهٔ بالا هستند، با نام کاربری و گذرواژه. سرورهای AnyConnect / ocserv اهداف معمول‌اند.';

  @override
  String get emberProfileEditorTheServerDidNot =>
      'سرور گواهی ارائه نکرد — نشانی و پورت را بررسی کنید.';

  @override
  String get emberProfileEditorTheseShapeTheWireguard =>
      'این‌ها دست‌دهی WireGuard را شکل می‌دهند تا با امضای سادهٔ پروتکل تطابق نکند. هنگام اتصال توسط موتور AmneziaWG اعمال می‌شوند و هنگام خروجی بازنویسی می‌شوند. سرور باید یک سرور AmneziaWG با مقادیر منطبق باشد — در برابر یک سرور سادهٔ WireGuard، آن‌ها را خالی بگذارید؛ اگر تونل مبهم‌سازی‌شده به سرور نرسد، Ember به WireGuard ساده برمی‌گردد.';

  @override
  String get emberProfileEditorThisPluginIsNot =>
      'این افزونه اعمال نمی‌شود — هسته از افزونه پشتیبانی نمی‌کند. پروفایل بدون آن متصل می‌شود.';

  @override
  String get emberProfileEditorThisProfileHasNo =>
      'این پروفایل رمزگذاری ندارد. در بخش امنیت «اجازهٔ بدون رمزگذاری» را روشن کنید تا ذخیره شود.';

  @override
  String get emberProfileEditorTlsFragmentation => 'تکه‌بندی TLS';

  @override
  String get emberProfileEditorTlsShapingNeedsSecurity =>
      'شکل‌دهی TLS نیاز دارد امنیت روی TLS تنظیم باشد. نویز TCP در زیر با هر امنیتی کار می‌کند.';

  @override
  String get emberProfileEditorTuicConnectsThroughThe =>
      'TUIC از طریق موتور sing-box داخلی برنامه متصل می‌شود.';

  @override
  String get emberProfileEditorUnfilterSniShape => 'شکل SNI بدون پالایه';

  @override
  String get emberProfileEditorUploadSpeed => 'سرعت آپلود';

  @override
  String get emberProfileEditorUseTheGlobalSetting => 'استفاده از تنظیم سراسری';

  @override
  String get emberProfileEditorVersion4IsWhat =>
      'نسخهٔ 4 همان است که موتور همراه می‌پذیرد؛ نسخهٔ 5 توسط آن رد می‌شود.';

  @override
  String get emberProfileEditorVlessEncryptionMlkem768Empty =>
      'رمزگذاری VLESS (mlkem768…؛ خالی = هیچ)';

  @override
  String get emberProfileEditorVlessEncryptionMustLook =>
      'رمزگذاری VLESS باید شبیه mlkem768x25519plus.native.0rtt.… باشد — اصلاحش کنید یا فیلد را خالی کنید.';

  @override
  String get emberProfileEditorXdnsNeedsADomain =>
      'XDNS به دامنه‌ای نیاز دارد که رکوردهای NS آن به یک سرور XDNS-توانا اشاره کنند. XICMP آزمایشی است: بسیاری از هسته‌ها و اپراتورها محموله‌های echo را می‌اندازند، پس یک پروفایل می‌تواند همهٔ بررسی‌ها را بگذراند و همچنان هیچ چیز عبور ندهد — اگر متصل شد اما چیزی بار نشد، آن را خاموش کنید.';

  @override
  String get emberProfileEditorXdnsResolverHostOr =>
      'ریزولور XDNS (هاست یا host:port)';

  @override
  String get emberProfileEditorXdnsTunnelDomain => 'دامنهٔ تونل XDNS';

  @override
  String get emberProfileEditorXhttpMode => 'حالت XHTTP';

  @override
  String get emberProfileEditorXicmpDatagramMode => 'حالت دیتاگرام XICMP';

  @override
  String get emberProfileEditorYourOwnLabelFor =>
      'برچسب خودتان برای این پیکربندی — در تازه‌سازی‌های اشتراک باقی می‌ماند. نام سرور روی پیوند اشتراک می‌ماند.';

  @override
  String get emberProfileRow1Day => '1 روز';

  @override
  String get emberProfileRow1Hour => '1 ساعت';

  @override
  String get emberProfileRow1Week => '1 هفته';

  @override
  String get emberProfileRow30Days => '30 روز';

  @override
  String get emberProfileRowActive => 'فعال';

  @override
  String get emberProfileRowAddToFavorites => 'افزودن به علاقه‌مندی‌ها';

  @override
  String get emberProfileRowCheckServices => 'بررسی سرویس‌ها';

  @override
  String get emberProfileRowConfigName => 'نام پیکربندی';

  @override
  String get emberProfileRowCopyLink => 'کپی پیوند';

  @override
  String get emberProfileRowCopyProtectedLinku2026 => 'کپی پیوند محافظت‌شده…';

  @override
  String get emberProfileRowDeleteProfile => 'پروفایل حذف شود؟';

  @override
  String emberProfileRowDeleteThisCannotBe(String displayName) {
    return '«$displayName» حذف شود؟ این کار برگشت‌ناپذیر است. اگر متصل باشد، ابتدا قطع می‌شود.';
  }

  @override
  String get emberProfileRowDisconnect => 'قطع اتصال';

  @override
  String emberProfileRowDown(
    String speedTest,
    String value,
    String fmtRate,
    String value2,
  ) {
    return '$speedTest: $valueدانلود $fmtRate$value2';
  }

  @override
  String get emberProfileRowExpiresIn => 'انقضا در';

  @override
  String emberProfileRowLastSpeedTest(String fmtRate) {
    return 'آخرین آزمون سرعت $fmtRate';
  }

  @override
  String get emberProfileRowNotSecure => 'امن نیست';

  @override
  String emberProfileRowNotSecureThisIs(String insecureProxyReason) {
    return 'امن نیست — این $insecureProxyReason است. هر کسی در مسیر شبکه می‌تواند ترافیک عبوری از آن را بخواند.';
  }

  @override
  String get emberProfileRowProtectedLink => 'پیوند محافظت‌شده';

  @override
  String get emberProfileRowProtectedLinkCopiedIt =>
      'پیوند محافظت‌شده کپی شد — در یک دقیقه خودش پاک می‌شود.';

  @override
  String get emberProfileRowRemoveFromFavorites => 'حذف از علاقه‌مندی‌ها';

  @override
  String get emberProfileRowRename => 'تغییر نام';

  @override
  String get emberProfileRowRenameConfig => 'تغییر نام پیکربندی';

  @override
  String get emberProfileRowRenameu2026 => 'تغییر نام…';

  @override
  String get emberProfileRowSandboxTest => 'آزمون سندباکس';

  @override
  String get emberProfileRowSidecarBusy => 'سایدکار مشغول است';

  @override
  String emberProfileRowSpeedTestDownUp(String fmtRate, String fmtRate2) {
    return 'آزمون سرعت دانلود $fmtRate · آپلود $fmtRate2';
  }

  @override
  String get emberProfileRowTcpConnectFailed => 'اتصال TCP ناموفق بود';

  @override
  String get emberProfileRowTcpConnectFailedThe =>
      'اتصال TCP ناموفق بود — نقطهٔ پایانی پاسخ نداد.';

  @override
  String emberProfileRowTcpConnectMs(String latDigits) {
    return 'اتصال TCP $latDigits میلی‌ثانیه';
  }

  @override
  String emberProfileRowTcpConnectMs2(String latDigits) {
    return 'اتصال TCP: $latDigits میلی‌ثانیه';
  }

  @override
  String get emberProfileRowTcpPing => 'پینگ TCP';

  @override
  String emberProfileRowText(
    String delayTest,
    String latDigits,
    String msUnit,
  ) {
    return '$delayTest: $latDigits $msUnit';
  }

  @override
  String get emberProfileRowTheLinkIsEncrypted =>
      'پیوند با این گذرواژه رمزگذاری شده و یک انقضا دارد. گذرواژه را جداگانه به اشتراک بگذارید.';

  @override
  String get emberProfileRowTheTunnelDidNot =>
      'تونل شروع نشد — گزارش‌های هسته را بررسی کنید';

  @override
  String get emberProfileRowUnknown => 'ناشناخته';

  @override
  String emberProfileRowWarmMs(String latDigits) {
    return 'گرم ${latDigits}ms';
  }

  @override
  String get emberServers1SubscriptionCouldNot =>
      '1 اشتراک نتوانست به‌صورت خودکار تازه شود — فهرستش ممکن است قدیمی باشد.';

  @override
  String get emberServersAdd => 'افزودن';

  @override
  String get emberServersAllConfigs => 'همهٔ پیکربندی‌ها';

  @override
  String get emberServersByCountry => 'بر اساس کشور';

  @override
  String get emberServersCfCleanIp => 'IP پاک CF';

  @override
  String get emberServersCheckingTlsHandshakes =>
      'در حال بررسی دست‌دهی‌های TLS';

  @override
  String get emberServersClearSearch => 'پاک کردن جستجو';

  @override
  String get emberServersClearSelection => 'پاک کردن انتخاب';

  @override
  String get emberServersCloudflareEndpoints => 'نقاط پایانی Cloudflare';

  @override
  String get emberServersConfigsFromASubscription =>
      'پیکربندی‌های یک اشتراک در تازه‌سازی بعدی آن برمی‌گردند؛ پیکربندی‌های دستی برای همیشه رفته‌اند.';

  @override
  String get emberServersCouldNotLoadLocations => 'مکان‌ها بارگذاری نشدند.';

  @override
  String get emberServersDelete => 'حذف';

  @override
  String emberServersDeleteConfigs(String length) {
    return '$length پیکربندی حذف شود؟';
  }

  @override
  String get emberServersEveryConfigWhoseLast =>
      'هر پیکربندی‌ای که آخرین آزمون تأخیرش ناموفق بوده حذف می‌شود. پیکربندی‌هایی که هرگز آزموده نشده‌اند می‌مانند.';

  @override
  String get emberServersFailed => 'ناموفق';

  @override
  String get emberServersKeepFastestN => 'نگه داشتن سریع‌ترین N…';

  @override
  String get emberServersKeepOnlyWorking => 'فقط کاراها بمانند؟';

  @override
  String get emberServersKeepWorkingOnly => 'فقط کاراها بمانند';

  @override
  String get emberServersMozillaLocations => 'مکان‌های Mozilla';

  @override
  String get emberServersNoConfigsMatchThe =>
      'هیچ پیکربندی‌ای با جستجو تطابق ندارد.';

  @override
  String get emberServersNothingToRemove => 'چیزی برای حذف نیست';

  @override
  String get emberServersPingSweepAllConfigs => 'جاروب پینگ — همهٔ پیکربندی‌ها';

  @override
  String emberServersPingSweepTestedAnswered(
    String tested,
    String answered,
    String cut,
  ) {
    return 'جاروب پینگ: $tested آزموده شد · $answered پاسخ داد · $cut به قرنطینه بریده شد';
  }

  @override
  String get emberServersPingThisGroup => 'پینگ این گروه';

  @override
  String get emberServersProbingEndpoints => 'در حال کاوش نقاط پایانی';

  @override
  String get emberServersQrScan => 'اسکن QR';

  @override
  String emberServersRecentlyDeleted(String latDigits) {
    return 'اخیراً حذف‌شده‌ها ($latDigits)';
  }

  @override
  String get emberServersRemoveFailed => 'حذف ناموفق‌ها';

  @override
  String emberServersRemovedFailedConfig(String latDigits, String value) {
    return '$latDigits پیکربندی ناموفق$value حذف شد';
  }

  @override
  String emberServersRemovedSlowerConfig(String latDigits, String value) {
    return '$latDigits پیکربندی کندتر$value حذف شد';
  }

  @override
  String emberServersSelected(String latDigits) {
    return '$latDigits انتخاب شد';
  }

  @override
  String get emberServersShownConfigs => 'پیکربندی‌های نمایش‌داده‌شده';

  @override
  String get emberServersStar => 'ستاره';

  @override
  String get emberServersStopPing => 'توقف پینگ';

  @override
  String get emberServersStoppingPreviousScanTapAgain =>
      'اسکن قبلی در حال توقف است — برای پینگ دوباره بزنید';

  @override
  String emberServersSubscriptionsCouldNotRefresh(String failing) {
    return '$failing اشتراک نتوانستند به‌صورت خودکار تازه شوند — فهرست‌هایشان ممکن است قدیمی باشد.';
  }

  @override
  String get emberServersTest => 'آزمون';

  @override
  String get emberServersTestingTunnels => 'در حال آزمون تونل‌ها';

  @override
  String emberServersTheLocationDidNot(String value) {
    return 'مکان تغییر نکرد: $value';
  }

  @override
  String get emberServersTheSelectedConfigsAre =>
      'پیکربندی‌های انتخاب‌شده حذف می‌شوند. پیکربندی‌ای که متصل است ابتدا قطع می‌شود.';

  @override
  String get emberServersUnknownExit => 'خروجی ناشناخته';

  @override
  String get emberServersV2ray => 'V2Ray';

  @override
  String emberServersWorkingCount(String base, String latDigits) {
    return '$base · $latDigits کارا';
  }

  @override
  String emberProfileRowUpRate(String fmtRate) {
    return ' · آپلود $fmtRate';
  }

  @override
  String get emberLanternPagesAddYourLanternServer =>
      'سرور Lantern خود را اضافه کنید';

  @override
  String get emberLanternPagesDeleteTheSavedLantern =>
      'گزارش‌های ذخیره‌شدهٔ Lantern حذف شوند؟';

  @override
  String get emberLanternPagesLantern => 'Lantern';

  @override
  String get emberLanternPagesLanternChoosesTheFastest =>
      'Lantern خودش سریع‌ترین خروجی را انتخاب می‌کند.';

  @override
  String get emberLanternPagesLanternLogs => 'گزارش‌های Lantern';

  @override
  String get emberLanternPagesLanternSendsTheServices =>
      'Lantern سرویس‌های روی فهرست خودش را مستقیم می‌فرستد، بیرون از تونل.';

  @override
  String get emberLanternPagesNoAccountLanternConnects =>
      'بدون حساب — Lantern به‌صورت ناشناس متصل می‌شود.';

  @override
  String get emberLanternPagesNoListCachedYet => 'هنوز فهرستی کش نشده است.';

  @override
  String get emberLanternPagesNoServerKeyYet =>
      'هنوز کلید سروری نیست — پیوند lantern://ای را که مدیر سرور شما چاپ می‌کند بچسبانید.';

  @override
  String get emberLanternPagesNoServerListYet =>
      'هنوز فهرست سروری نیست — هسته هنگام اتصال یکی می‌گیرد، یا اکنون بگیریدش.';

  @override
  String get emberLanternPagesNotConnected => 'متصل نیست';

  @override
  String get emberLanternPagesPasteKey => 'چسباندن کلید';

  @override
  String get emberLanternPagesPasteTheLanternKey =>
      'کلید lantern://ای را که مدیر سرور شما چاپ می‌کند بچسبانید. با هستهٔ Lantern به‌عنوان سرور خصوصی شما ثبت می‌شود — به پیکربندی‌های V2Ray اضافه نمی‌شود.';

  @override
  String get emberLanternPagesPrivateServer => 'سرور خصوصی';

  @override
  String get emberLanternPagesRefreshList => 'تازه‌سازی فهرست';

  @override
  String get emberLanternPagesRemoveKey => 'حذف کلید';

  @override
  String get emberLanternPagesReplaceKey => 'جایگزینی کلید';

  @override
  String get emberLanternPagesSaveKey => 'ذخیرهٔ کلید';

  @override
  String get emberLanternPagesServerKeySaved => 'کلید سرور ذخیره شد.';

  @override
  String get emberLanternPagesServerList => 'فهرست سرور';

  @override
  String emberLanternPagesServerListUpdatedServers(String latDigits) {
    return 'فهرست سرور به‌روز شد — $latDigits سرور';
  }

  @override
  String get emberLanternPagesServerMode => 'حالت سرور';

  @override
  String emberLanternPagesServers(String latDigits) {
    return 'سرورها: $latDigits';
  }

  @override
  String emberLanternPagesServersCached(String latDigits) {
    return '$latDigits سرور کش شد.';
  }

  @override
  String emberLanternPagesServersInTheCurrent(String latDigits) {
    return '$latDigits سرور در فهرست کنونی';
  }

  @override
  String emberLanternPagesServersInTheCurrent2(String latDigits) {
    return '$latDigits سرور در فهرست کنونی. خودکار می‌گذارد هسته سریع‌ترین خروجی را انتخاب کند؛ انتخاب یک سرور اتصال را به آن سنجاق می‌کند — هنگام اتصال تعویض بی‌درنگ رخ می‌دهد، هنگام قطع انتخاب در اتصال بعدی اعمال می‌شود.';
  }

  @override
  String get emberLanternPagesSmartRouting => 'مسیریابی هوشمند';

  @override
  String get emberLanternPagesThatTextCarriesNo =>
      'آن متن هیچ کلید سرور خصوصی lantern://ای ندارد.';

  @override
  String get emberLanternPagesTheCoreChoosesThe =>
      'هسته سریع‌ترین خروجی را انتخاب می‌کند';

  @override
  String get emberLanternPagesTheEngineReportedAn =>
      'موتور یک خطا گزارش کرد — جزئیات در گزارش‌های موتور است.';

  @override
  String get emberLanternPagesTheLanternCoreIs =>
      'هستهٔ Lantern در این ساخت گنجانده نشده است (برای گوشی‌های arm64 ارسال می‌شود).';

  @override
  String get emberLanternPagesTheLanternEngineFailed =>
      'موتور Lantern شروع نشد';

  @override
  String get emberLanternPagesTheListHasNot =>
      'فهرست هنوز نرسیده است — لحظه‌ای دیگر دوباره تلاش کنید';

  @override
  String get emberLanternPagesYourOwnServerIn =>
      'سرور خودتان — در حالت خصوصی پیش از اتصال با خود هستهٔ Lantern ثبت می‌شود و اتصال به آن سنجاق می‌شود. کشورش پس از اولین ثبت اینجا نمایش داده می‌شود.';

  @override
  String emberLanternPagesYourOwnServerRegistered(String privateName) {
    return 'سرور خودتان ($privateName) — در حالت خصوصی با خود هستهٔ Lantern ثبت شده و اتصال به آن سنجاق شده است: همین سرور، یا هیچ اتصالی.';
  }

  @override
  String get emberMozillaBootstrapBootstrapFailed => 'راه‌اندازی ناموفق بود.';

  @override
  String emberMozillaBootstrapBootstrapVia(String donorName) {
    return 'راه‌اندازی از طریق $donorName…';
  }

  @override
  String get emberMozillaBootstrapBootstrapVia2 => 'راه‌اندازی از طریق';

  @override
  String get emberMozillaBootstrapBootstrapViaCloudflareRelay =>
      'راه‌اندازی از طریق رلهٔ Cloudflare در اتصال بعدی';

  @override
  String emberMozillaBootstrapBootstrapViaCouldNot(String donorName) {
    return 'راه‌اندازی از طریق $donorName نتوانست شروع شود.';
  }

  @override
  String emberMozillaBootstrapBootstrapViaFailed(String donorName) {
    return 'راه‌اندازی از طریق $donorName ناموفق بود.';
  }

  @override
  String emberMozillaBootstrapBootstrapViaOnNext(String donorName) {
    return 'راه‌اندازی از طریق $donorName در اتصال بعدی';
  }

  @override
  String emberMozillaBootstrapBootstrapViaTimedOut(String donorName) {
    return 'راه‌اندازی از طریق $donorName مهلتش تمام شد — دهنده بالا نیامد.';
  }

  @override
  String get emberMozillaBootstrapCloudflareRelay => 'رلهٔ Cloudflare';

  @override
  String get emberMozillaBootstrapControlPlaneRelay => 'رلهٔ صفحهٔ کنترل';

  @override
  String get emberMozillaBootstrapKeySavedTypeTo =>
      'کلید ذخیره شد — برای جایگزینی تایپ کنید';

  @override
  String get emberMozillaBootstrapNoV2rayConfigIs =>
      'هیچ پیکربندی V2Rayای برای راه‌اندازی از طریق آن انتخاب نشده است.';

  @override
  String get emberMozillaBootstrapOnlyMozillaSignIn =>
      'فقط درخواست‌های ورود و گذرنامهٔ Mozilla از رله عبور می‌کنند — هرگز ترافیک تونل نه.';

  @override
  String get emberMozillaBootstrapPassReady => 'گذرنامه آماده است';

  @override
  String get emberMozillaBootstrapPassReadyU2014Mozilla =>
      'گذرنامه آماده است — Mozilla اکنون می‌تواند مستقیم متصل شود.';

  @override
  String get emberMozillaBootstrapPrepareNow => 'آماده‌سازی اکنون';

  @override
  String get emberMozillaBootstrapRelayBaseUrl => 'URL پایهٔ رله';

  @override
  String get emberMozillaBootstrapRelayKey => 'کلید رله';

  @override
  String get emberMozillaBootstrapRelaySaved => 'رله ذخیره شد.';

  @override
  String get emberMozillaBootstrapSaveRelay => 'ذخیرهٔ رله';

  @override
  String get emberMozillaBootstrapTheRelayCouldNot =>
      'رله ذخیره نشد — URL و کلید را بررسی کنید.';

  @override
  String get emberMozillaBootstrapTheRelayKeySecret =>
      'سکرت RELAY_KEY ورکر شما';

  @override
  String get emberMozillaBootstrapApiRelaySub =>
      'درخواست‌های ورود Mozilla را وقتی مسیر مستقیم مسدود است از رلهٔ ذخیره‌شده عبور دهد.';

  @override
  String get emberMozillaBootstrapApiRelayToggle =>
      'استفاده از رله برای درخواست‌های صفحهٔ کنترل';

  @override
  String get emberMozillaBootstrapCopyReport => 'کپی گزارش';

  @override
  String get emberMozillaBootstrapRelayTestCoreUnreachable =>
      'دسترسی به هسته ممکن نشد.';

  @override
  String get emberMozillaBootstrapRelayTestFailed => 'تست رله ناموفق بود';

  @override
  String get emberMozillaBootstrapRelayTestPassed => 'تست رله موفق بود';

  @override
  String get emberMozillaBootstrapReportCopied => 'گزارش کپی شد';

  @override
  String get emberMozillaBootstrapSharedRelay => 'رلهٔ مشترک';

  @override
  String get emberMozillaBootstrapSharedRelayCouldNot => 'رلهٔ مشترک روشن نشد.';

  @override
  String get emberMozillaBootstrapSharedRelaySub =>
      'وقتی Mozilla مسدود است از استخر رلهٔ مشترک Guardian استفاده شود. هنوز هیچ فهرست رله‌ای تنظیم نشده است.';

  @override
  String get emberMozillaBootstrapSharedRelayNoHost =>
      'رلهٔ مشترک: هیچ میزبان رله‌ای پیکربندی نشده است — استخر هنوز گرهی ندارد.';

  @override
  String get emberMozillaBootstrapSharedRelayToggle => 'رلهٔ مشترک Guardian';

  @override
  String get emberMozillaBootstrapTestRelay => 'تست رله';

  @override
  String get emberMozillaBootstrapTesting => 'در حال تست…';

  @override
  String get emberMozillaBootstrapWarpBackup =>
      'پشتیبان WARP وقتی Mozilla ناموفق است';

  @override
  String get emberMozillaBootstrapWarpBackupFailed =>
      'Mozilla ناموفق بود و پشتیبان WARP هم ناموفق بود.';

  @override
  String get emberMozillaBootstrapWarpBackupOn =>
      'Mozilla ناموفق بود — با WARP وصل شد';

  @override
  String get emberMozillaBootstrapWarpBackupSub =>
      'اگر Mozilla وصل نشد، به‌جای آن با WARP وصل شود. پیش‌فرض خاموش است.';

  @override
  String get emberMozillaBootstrapWhenMozillaIsBlocked =>
      'وقتی Mozilla در این منطقه مسدود است (HTTP 451)، یک تحویل ورود از طریق مسیری دیگر گذرنامهٔ مورد نیاز Mozilla را می‌گیرد؛ خود تونل همیشه مستقیم متصل می‌شود.';

  @override
  String get emberOpenvpnPagesAuthFailed => 'احراز ناموفق بود';

  @override
  String get emberOpenvpnPagesAuthenticationFailed => 'احراز هویت ناموفق بود';

  @override
  String get emberOpenvpnPagesChange => 'تغییر';

  @override
  String get emberOpenvpnPagesClearLogs => 'پاک کردن گزارش‌ها';

  @override
  String get emberOpenvpnPagesClearLogs2 => 'گزارش‌ها پاک شوند؟';

  @override
  String get emberOpenvpnPagesCouldNotSaveThe =>
      'اعتبارنامه‌ها روی این دستگاه ذخیره نشدند';

  @override
  String get emberOpenvpnPagesCouldNotSaveThe2 => 'اعتبارنامه‌ها ذخیره نشدند';

  @override
  String get emberOpenvpnPagesCredentialsAreKeptIn =>
      'اعتبارنامه‌ها در keystore سیستم نگه داشته می‌شوند و هرگز دستگاه را ترک نمی‌کنند.';

  @override
  String emberOpenvpnPagesCredentialsSavedFor(String name) {
    return 'اعتبارنامه‌ها برای $name ذخیره شدند';
  }

  @override
  String get emberOpenvpnPagesCredentialsSavedOnThis =>
      'اعتبارنامه‌ها روی این دستگاه ذخیره شدند (keystore).';

  @override
  String get emberOpenvpnPagesDeleteProfile => 'حذف پروفایل';

  @override
  String get emberOpenvpnPagesDeleteTheSavedOpenvpn =>
      'گزارش‌های ذخیره‌شدهٔ OpenVPN حذف شوند؟';

  @override
  String emberOpenvpnPagesDeleteThisCannotBe(String name) {
    return '«$name» حذف شود؟ این کار برگشت‌ناپذیر است. اگر متصل باشد، ابتدا قطع می‌شود.';
  }

  @override
  String get emberOpenvpnPagesEngineLog => 'گزارش موتور';

  @override
  String get emberOpenvpnPagesEngineLogLastLines => 'گزارش موتور (خطوط آخر)';

  @override
  String emberOpenvpnPagesExit(String exitLine) {
    return 'خروجی: $exitLine';
  }

  @override
  String get emberOpenvpnPagesImportAOvpnFile =>
      'یک فایل .ovpn از حافظه وارد کنید یا یکی بچسبانید. پروفایل در فهرست این موتور می‌نشیند، انتخاب‌شده و آمادهٔ اتصال.';

  @override
  String emberOpenvpnPagesImportFailed(
    String ovpnImportErrorText,
    String ovpnImportErrorText2,
  ) {
    return 'واردات ناموفق بود — $ovpnImportErrorText$ovpnImportErrorText2';
  }

  @override
  String get emberOpenvpnPagesImportPaste => 'وارد کردن با چسباندن';

  @override
  String emberOpenvpnPagesImported(String name) {
    return '$name وارد شد';
  }

  @override
  String emberOpenvpnPagesImportedProfileS(String latDigits) {
    return '$latDigits پروفایل واردشده';
  }

  @override
  String emberOpenvpnPagesImportedProfileSOpenvpn(String latDigits) {
    return '$latDigits پروفایل واردشده. OpenVPN یک مشتری ساده است — فایل‌های .ovpn خودتان را در زبانهٔ سرورها وارد کنید.';
  }

  @override
  String get emberOpenvpnPagesIpv6IsNotCaptured =>
      'IPv6 توسط این نشست گرفته نمی‌شود — ترافیک IPv6 بیرون تونل می‌ماند و نشانی IP کنونی شما را نگه می‌دارد.';

  @override
  String emberOpenvpnPagesItStoppedAtStage(String lastStage) {
    return 'در مرحلهٔ «$lastStage» بدون خاموشی تمیز ایستاد — رد کامل در گزارش موتور است.';
  }

  @override
  String get emberOpenvpnPagesKillSwitchHoldingThe =>
      'کلید قطع اضطراری نگه داشته است: نشست افتاد و تونلش نگه داشته می‌شود تا ترافیک مسدود بماند به‌جای مستقیم رفتن. برای پاک کردنش دوباره متصل یا قطع شوید.';

  @override
  String get emberOpenvpnPagesLastSessionEndedUnexpectedly =>
      'نشست قبلی به‌صورت غیرمنتظره پایان یافت';

  @override
  String emberOpenvpnPagesLastSessionStage(String lastStage, String value) {
    return 'آخرین مرحلهٔ نشست: $lastStage$value';
  }

  @override
  String get emberOpenvpnPagesMeasureLatency => 'اندازه‌گیری تأخیر';

  @override
  String get emberOpenvpnPagesNoProfileMatchesThe =>
      'هیچ پروفایلی با جستجو تطابق ندارد.';

  @override
  String get emberOpenvpnPagesNoProfileSelected => 'پروفایلی انتخاب نشده است.';

  @override
  String get emberOpenvpnPagesNoProfilesYetImport =>
      'هنوز پروفایلی نیست — یک فایل .ovpn وارد کنید تا شروع کنید.';

  @override
  String get emberOpenvpnPagesNoSavedCredentialsFor =>
      'اعتبارنامهٔ ذخیره‌شده‌ای برای این پروفایل نیست.';

  @override
  String emberOpenvpnPagesNotHonouredOnA(String value) {
    return 'روی گوشی رعایت نمی‌شود: $value';
  }

  @override
  String get emberOpenvpnPagesOpenvpn => 'OpenVPN';

  @override
  String get emberOpenvpnPagesOpenvpnHereIsA =>
      'OpenVPN اینجا یک مشتری ساده برای پروفایل‌های .ovpn خودتان است — آن‌ها و اعتبارنامه‌های ذخیره‌شده‌شان را در زبانهٔ سرورها مدیریت کنید.';

  @override
  String get emberOpenvpnPagesOpenvpnLogs => 'گزارش‌های OpenVPN';

  @override
  String get emberOpenvpnPagesOpenvpnProfiles => 'پروفایل‌های OpenVPN';

  @override
  String get emberOpenvpnPagesPasteAOvpnProfile => 'یک پروفایل .ovpn بچسبانید';

  @override
  String emberOpenvpnPagesProfile(String name) {
    return 'پروفایل: $name';
  }

  @override
  String get emberOpenvpnPagesProfileName => 'نام پروفایل';

  @override
  String get emberOpenvpnPagesProfiles => 'پروفایل‌ها';

  @override
  String get emberOpenvpnPagesRemoveSaved => 'حذف ذخیره‌شده';

  @override
  String get emberOpenvpnPagesRenameProfile => 'تغییر نام پروفایل';

  @override
  String get emberOpenvpnPagesSaveOnThisDevice =>
      'ذخیره روی این دستگاه (keystore)';

  @override
  String get emberOpenvpnPagesSavedCredentials => 'اعتبارنامه‌های ذخیره‌شده';

  @override
  String get emberOpenvpnPagesSavedCredentialsCouldNot =>
      'اعتبارنامه‌های ذخیره‌شده روی این دستگاه خوانده نشدند. دوباره تنظیمشان کنید تا ورودی جایگزین شود.';

  @override
  String emberOpenvpnPagesSavedCredentialsRemovedFor(String name) {
    return 'اعتبارنامه‌های ذخیره‌شده برای $name حذف شدند';
  }

  @override
  String get emberOpenvpnPagesSearchProfiles => 'جستجوی پروفایل‌ها';

  @override
  String get emberOpenvpnPagesSessionTrail => 'رد نشست';

  @override
  String get emberOpenvpnPagesSetCredentials => 'تنظیم اعتبارنامه‌ها';

  @override
  String get emberOpenvpnPagesStatus => 'وضعیت';

  @override
  String get emberOpenvpnPagesThatProfileCouldNot => 'آن پروفایل وارد نشد';

  @override
  String get emberOpenvpnPagesThatTextIsNot =>
      'آن متن یک پروفایل مشتری OpenVPN نیست';

  @override
  String get emberOpenvpnPagesTheCoreRejectedIt => 'هسته آن را رد کرد';

  @override
  String get emberOpenvpnPagesTheLogsCouldNot => 'گزارش‌ها بار نشدند.';

  @override
  String get emberOpenvpnPagesTheOpenvpnCoreIs =>
      'هستهٔ OpenVPN در این ساخت گنجانده نشده است (برای گوشی‌های arm64 ارسال می‌شود).';

  @override
  String get emberOpenvpnPagesTheOpenvpnEngineFailed =>
      'موتور OpenVPN ناموفق بود';

  @override
  String get emberOpenvpnPagesTheSavedCredentialsCould =>
      'اعتبارنامه‌های ذخیره‌شده روی این دستگاه خوانده نشدند — دوباره واردشان کنید تا جایگزین شوند.';

  @override
  String emberOpenvpnPagesTheSavedCredentialsFor(String name) {
    return 'اعتبارنامه‌های ذخیره‌شده برای $name کار نکردند. دوباره واردشان کنید؟ جفت ذخیره‌شده جایگزین می‌شود.';
  }

  @override
  String get emberOpenvpnPagesTheServerRejectedThe =>
      'سرور گذرواژهٔ ذخیره‌شده را رد کرد';

  @override
  String get emberOpenvpnPagesUsernameEmail => 'نام کاربری / ایمیل';

  @override
  String get emberOpenvpnPagesYourOwnOvpnProfiles =>
      'پروفایل‌های .ovpn خودتان — یکی وارد کنید، برای انتخاب بزنید، از خانه متصل شوید. برای مدیریت اعتبارنامه‌های ذخیره‌شده‌اش پروفایل را طولانی فشار دهید.';

  @override
  String get emberOpenvpnPagesYourOwnProfiles => 'پروفایل‌های خودتان';

  @override
  String get emberPsiphonPagesAddCdnEdge => 'افزودن لبهٔ CDN';

  @override
  String get emberPsiphonPagesAddCustomEdge => 'افزودن لبهٔ سفارشی';

  @override
  String get emberPsiphonPagesAggressiveTunnelEstablishmentAttempts =>
      'تلاش‌های تهاجمی برقراری تونل';

  @override
  String get emberPsiphonPagesBridgeMode => 'حالت پل';

  @override
  String get emberPsiphonPagesBridgesOnly => 'فقط پل‌ها';

  @override
  String get emberPsiphonPagesCdnEdges => 'لبه‌های CDN';

  @override
  String get emberPsiphonPagesCdnFronting => 'جبهه‌سازی CDN';

  @override
  String get emberPsiphonPagesChainThroughTheUpstream =>
      'زنجیره از طریق پروکسی بالادستی تنظیم‌شده در زیر';

  @override
  String get emberPsiphonPagesConnectionMethod => 'روش اتصال';

  @override
  String get emberPsiphonPagesConnectionStrategy => 'راهبرد اتصال';

  @override
  String get emberPsiphonPagesCustomEdgesAreTest =>
      'لبه‌های سفارشی فقط-آزمودنی‌اند';

  @override
  String emberPsiphonPagesCustomTestOnlySni(String value) {
    return 'سفارشی · فقط آزمون · SNI $value';
  }

  @override
  String get emberPsiphonPagesDeleteTheSavedPsiphon =>
      'گزارش‌های ذخیره‌شدهٔ Psiphon حذف شوند؟';

  @override
  String get emberPsiphonPagesDisableTimeouts => 'غیرفعال کردن مهلت‌ها';

  @override
  String get emberPsiphonPagesEachEntryIsTested =>
      'هر ورودی با یک دست‌دهی واقعی TCP + TLS آزموده می‌شود؛ عدد، تأخیر همان دست‌دهی است. فقط لبه‌های داخلی Akamai/Fastly هسته را تغذیه می‌کنند — لبه‌های سفارشی یک فهرست تماشای فقط-آزمودنی‌اند.';

  @override
  String emberPsiphonPagesEdges(String latDigits) {
    return '$latDigits لبه';
  }

  @override
  String get emberPsiphonPagesEnginePsiphon => 'موتور · PSIPHON';

  @override
  String get emberPsiphonPagesEveryProtocolDirectNo =>
      'هر پروتکل، مستقیم — بدون جبهه‌سازی، بدون in-proxy';

  @override
  String get emberPsiphonPagesExitRegion => 'منطقهٔ خروجی';

  @override
  String get emberPsiphonPagesFeedTheFastestReachable =>
      'لبه‌های قابل دسترس سریع‌تر را به هسته بده';

  @override
  String get emberPsiphonPagesFrontedMeekAimedAt =>
      'Meek جبهه‌دار با هدف IPهای لبهٔ پاک آزموده‌شده';

  @override
  String get emberPsiphonPagesIpOrHostname => 'IP یا نام هاست';

  @override
  String emberPsiphonPagesLastWinnerOnThis(String psiphonMethodName) {
    return 'آخرین برنده روی این شبکه: $psiphonMethodName';
  }

  @override
  String get emberPsiphonPagesMeekThroughCdnFront =>
      'Meek از طریق دامنه‌های جبههٔ CDN، با لبه‌های اسکن‌شده + آزموده‌شده';

  @override
  String get emberPsiphonPagesNoBridges => 'بدون پل';

  @override
  String get emberPsiphonPagesNoEdgesYetThe =>
      'هنوز لبه‌ای نیست — فهرست داخلی با موتور بار می‌شود، یا یک لبهٔ سفارشی در زیر اضافه کنید.';

  @override
  String get emberPsiphonPagesOnlyThroughYourPaired =>
      'فقط از طریق ایستگاه Conduit شخصی جفت‌شدهٔ شما';

  @override
  String emberPsiphonPagesPaired(String value) {
    return 'جفت شد: $value';
  }

  @override
  String get emberPsiphonPagesPasteAFriendS =>
      'پیوند psiphon://pair/ یک دوست را بچسبانید تا از ایستگاه Conduit خصوصی او استفاده کنید.';

  @override
  String get emberPsiphonPagesPersonalConduitPairing => 'جفت‌سازی Conduit شخصی';

  @override
  String get emberPsiphonPagesPinThisEdge => 'سنجاق کردن این لبه';

  @override
  String get emberPsiphonPagesProbeTheEdgeList =>
      'فهرست لبه را هنگام اتصال با یک دست‌دهی TLS بکاو تا نتایج تازه هسته را تغذیه کنند';

  @override
  String get emberPsiphonPagesPsiphon => 'Psiphon';

  @override
  String get emberPsiphonPagesPublicShirokhorshidServerSet =>
      'مجموعه سرور عمومی Shirokhorshid به‌جای مجموعهٔ داخلی';

  @override
  String get emberPsiphonPagesRemoveEdge => 'لبه حذف شود؟';

  @override
  String get emberPsiphonPagesRemovePairing => 'حذف جفت‌سازی';

  @override
  String emberPsiphonPagesRemoveTheCustomEdge(String value) {
    return 'لبهٔ سفارشی $value حذف شود؟';
  }

  @override
  String get emberPsiphonPagesSavePairing => 'ذخیرهٔ جفت‌سازی';

  @override
  String get emberPsiphonPagesScanCdnEdgesBefore =>
      'اسکن لبه‌های CDN پیش از اتصال';

  @override
  String get emberPsiphonPagesScannedTestedEdgesCarry =>
      'لبه‌های اسکن‌شده + آزموده‌شده پلهٔ جبهه‌دار را حمل می‌کنند';

  @override
  String get emberPsiphonPagesShiroBootstrap => 'راه‌اندازی Shiro';

  @override
  String get emberPsiphonPagesSlowerAttemptsFewerEarly =>
      'تلاش‌های کندتر، تسلیم‌های زودهنگام کمتر';

  @override
  String emberPsiphonPagesSni(String value, String value2) {
    return '$value · SNI $value2';
  }

  @override
  String get emberPsiphonPagesSniHostname => 'نام هاست SNI';

  @override
  String emberPsiphonPagesSocks12700(String latDigits) {
    return 'SOCKS 127.0.0.1:$latDigits';
  }

  @override
  String get emberPsiphonPagesStrongMode => 'حالت قوی';

  @override
  String get emberPsiphonPagesTestAll => 'آزمون همه';

  @override
  String get emberPsiphonPagesThisIsNotA =>
      'این یک پیوند جفت‌سازی Conduit نیست — با psiphon://pair/ شروع می‌شود';

  @override
  String get emberPsiphonPagesTriesEachMethodIn =>
      'هر روش را به ترتیب امتحان می‌کند؛ برنده روی این شبکه دفعهٔ بعد اول می‌آید';

  @override
  String get emberPsiphonPagesTunnelThroughOtherUsers =>
      'تونل از طریق ایستگاه‌های Conduit کاربران دیگر (WebRTC)';

  @override
  String get emberPsiphonPagesUseFastestAutomatically =>
      'استفادهٔ خودکار از سریع‌ترین';

  @override
  String get emberRegionhopPageBridgeCredentials => 'اعتبارنامه‌های پل';

  @override
  String get emberRegionhopPageConnectToPanel => 'اتصال به پنل';

  @override
  String emberRegionhopPageConnected(String value) {
    return 'متصل · $value';
  }

  @override
  String emberRegionhopPageCouldNotLoadThe(String value) {
    return 'مکان‌ها بارگذاری نشدند — $value';
  }

  @override
  String get emberRegionhopPageEditPanelDetails => 'ویرایش جزئیات پنل';

  @override
  String emberRegionhopPageExit(String ip) {
    return 'خروجی $ip';
  }

  @override
  String emberRegionhopPageExit2(String exitRegion) {
    return 'خروجی $exitRegion';
  }

  @override
  String get emberRegionhopPageLoadingLocations => 'در حال بارگذاری مکان‌ها';

  @override
  String get emberRegionhopPageNoExitMeasuredYet =>
      'هنوز خروجی‌ای اندازه‌گیری نشده است';

  @override
  String get emberRegionhopPageNoLocationsOnThis =>
      'هنوز مکانی روی این پنل نیست — آن‌ها را در پنل وب اضافه کنید.';

  @override
  String get emberRegionhopPageOneLinePerLocation =>
      'در هر خط یک مکان: نام پورت کاربر گذرواژه';

  @override
  String emberRegionhopPagePanel(String latDigits, String value) {
    return 'پنل · $latDigits $value';
  }

  @override
  String get emberRegionhopPagePanelNotConnected => 'پنل · متصل نیست';

  @override
  String get emberRegionhopPagePanelPassword => 'گذرواژهٔ پنل';

  @override
  String get emberRegionhopPagePanelUnreachable => 'پنل در دسترس نیست';

  @override
  String get emberRegionhopPagePanelUrl => 'URL پنل';

  @override
  String get emberRegionhopPageRegionhop => 'RegionHop';

  @override
  String get emberRegionhopPageRegionhopIsYourOwn =>
      'RegionHop خروجی‌های Psiphon سرور خودتان است: هر مکان یک تونل روی سرور است که از طریق یک رلهٔ احراز‌شده روی همان دستگاه رسیده می‌شود. هیچ چیز اینجا تا وقتی روی اتصال نزنید با پنل تماس نمی‌گیرد.';

  @override
  String get emberRegionhopPageSelfHostedPsiphonPanel =>
      'پنل Psiphon خودمیزبانی‌شده';

  @override
  String get emberRegionhopPageTheFullPanelAddress =>
      'نشانی کامل پنل، شامل مسیرش';

  @override
  String get emberRegionhopPageThePanelReportedToo =>
      'پنل تلاش‌های ورود زیادی گزارش کرد';

  @override
  String emberRegionhopPageTheTunnelIsUp(String name) {
    return 'تونل برقرار است اما رله پاسخ نداد — regionhop-relay@$name را روی سرور بررسی کنید.';
  }

  @override
  String emberUrnetworkEnginePagesAccount(String label, String value) {
    return 'حساب: $label$value';
  }

  @override
  String get emberUrnetworkEnginePagesAppliesToTheNext =>
      'برای اتصال بعدی اعمال می‌شود';

  @override
  String get emberUrnetworkEnginePagesBestAvailableIsThe =>
      'بهترین موجود پیش‌فرض است';

  @override
  String get emberUrnetworkEnginePagesBestAvailableUrnetworkPicks =>
      'بهترین موجود — URnetwork خودش قوی‌ترین خروجی را انتخاب می‌کند.';

  @override
  String emberUrnetworkEnginePagesConnected(String value) {
    return 'متصل$value';
  }

  @override
  String emberUrnetworkEnginePagesConnectsWith(String label) {
    return 'متصل می‌شود با: $label';
  }

  @override
  String get emberUrnetworkEnginePagesDeleteTheSavedUrnetwork =>
      'گزارش‌های ذخیره‌شدهٔ URnetwork حذف شوند؟';

  @override
  String get emberUrnetworkEnginePagesEngine => 'موتور';

  @override
  String get emberUrnetworkEnginePagesLoadingLocations =>
      'در حال بارگذاری مکان‌ها…';

  @override
  String emberUrnetworkEnginePagesLocation(String reqName) {
    return 'مکان: $reqName';
  }

  @override
  String get emberUrnetworkEnginePagesLocation2 => 'مکان';

  @override
  String emberUrnetworkEnginePagesLocation3(String locationName) {
    return 'مکان: $locationName';
  }

  @override
  String get emberUrnetworkEnginePagesLocationBestAvailable =>
      'مکان: بهترین موجود';

  @override
  String get emberUrnetworkEnginePagesNoAccountYetAccounts =>
      'هنوز حسابی نیست. حساب‌ها و پروکسی‌های میزبانی‌شده در صفحهٔ URnetwork در تنظیمات زندگی می‌کنند.';

  @override
  String get emberUrnetworkEnginePagesNoLogsYet => 'هنوز گزارشی نیست.';

  @override
  String get emberUrnetworkEnginePagesNoUrnetworkAccountAdd =>
      'حساب URnetwork نیست — یکی در تنظیمات ← URnetwork اضافه کنید.';

  @override
  String get emberUrnetworkEnginePagesNoUrnetworkAccountYet =>
      'هنوز حساب URnetworkای نیست — یکی در تنظیمات ← URnetwork اضافه کنید.';

  @override
  String emberUrnetworkEnginePagesProviders(String latDigits) {
    return 'ارائه‌دهنده‌ها: $latDigits';
  }

  @override
  String get emberUrnetworkEnginePagesTheStrongestExitChosen =>
      'قوی‌ترین خروجی، انتخاب‌شده توسط URnetwork';

  @override
  String get emberUrnetworkEnginePagesTheUrnetworkCoreIs =>
      'هستهٔ URnetwork در این ساخت گنجانده نشده است (برای گوشی‌های arm64 ارسال می‌شود).';

  @override
  String get emberUrnetworkEnginePagesTheUrnetworkEngineFailed =>
      'موتور URnetwork شروع نشد';

  @override
  String get emberUrnetworkEnginePagesUrnetworkLogs => 'گزارش‌های URnetwork';

  @override
  String get emberUrnetworkPageAddAccount => 'افزودن حساب';

  @override
  String get emberUrnetworkPageAddProxy => 'افزودن پروکسی';

  @override
  String get emberUrnetworkPageAnyProviderOnThe => 'هر ارائه‌دهنده روی شبکه';

  @override
  String get emberUrnetworkPageApiKey => 'کلید API';

  @override
  String get emberUrnetworkPageApiKeyUrn => 'کلید API (urn_…)';

  @override
  String emberUrnetworkPageBalanceLeft(String urFormatBytes) {
    return 'موجودی · $urFormatBytes باقی‌مانده';
  }

  @override
  String get emberUrnetworkPageBestAvailable => 'بهترین موجود';

  @override
  String emberUrnetworkPageConfigs(String profileCount) {
    return '$profileCount پیکربندی';
  }

  @override
  String get emberUrnetworkPageDeleteProxy => 'حذف پروکسی';

  @override
  String get emberUrnetworkPageDeleteThisHostedProxy =>
      'این پروکسی میزبانی‌شده از حساب حذف شود؟ پروفایل‌هایش حذف می‌شوند و پروکسی هر جا استفاده شده از کار می‌افتد.';

  @override
  String get emberUrnetworkPageExitReplacing => 'در حال جایگزینی خروجی';

  @override
  String get emberUrnetworkPageLabelOptional => 'برچسب (اختیاری)';

  @override
  String emberUrnetworkPageLeft(
    String label,
    String urFormatBytes,
    String value,
  ) {
    return '$label · $urFormatBytes باقی‌مانده$value';
  }

  @override
  String get emberUrnetworkPageNewHostedProxy => 'پروکسی میزبانی‌شدهٔ تازه';

  @override
  String get emberUrnetworkPageNoConfigsYet => 'هنوز پیکربندی‌ای نیست';

  @override
  String get emberUrnetworkPageNoHostedProxiesOn =>
      'هنوز پروکسی میزبانی‌شده‌ای روی این حساب نیست — یکی اضافه کنید تا پیکربندی‌هایش را بگیرید.';

  @override
  String get emberUrnetworkPageNoUrnetworkAccountsYet =>
      'هنوز حساب URnetworkای نیست. یک حساب با کلید API آن اضافه کنید و پروکسی‌های میزبانی‌شده‌اش به‌عنوان پیکربندی ظاهر می‌شوند، نام‌گذاری‌شده بر اساس کشور خروجی‌شان.';

  @override
  String get emberUrnetworkPageNotRefreshedYet => 'هنوز تازه نشده است';

  @override
  String get emberUrnetworkPageOneProvideru2019sExitYours =>
      'خروجی یک ارائه‌دهنده، فقط مال شما، که کشورش را گزارش می‌کند. خاموش: یک خروجی اشتراکی در کشور.';

  @override
  String emberUrnetworkPageProviders(String providerCount) {
    return '$providerCount ارائه‌دهنده';
  }

  @override
  String emberUrnetworkPageRefreshed(String _timeOf) {
    return 'تازه شد $_timeOf';
  }

  @override
  String get emberUrnetworkPageRemoveAccount => 'حذف حساب';

  @override
  String emberUrnetworkPageRemoveItsApiKey(String displayName) {
    return '$displayName حذف شود؟ کلید API آن از خزانه حذف می‌شود و پروفایل‌های مدیریت‌شده‌اش حذف می‌شوند. خود حساب در URnetwork دست نمی‌خورد.';
  }

  @override
  String get emberUrnetworkPageResidentialExitsFromYour =>
      'خروجی‌های مسکونی از حساب‌های URnetwork شما';

  @override
  String get emberUrnetworkPageSharedExit => 'خروجی اشتراکی';

  @override
  String get emberUrnetworkPageTheKeyIsStored =>
      'کلید فقط در خزانهٔ دستگاه ذخیره می‌شود — هرگز در تنظیمات یا پشتیبان‌های برنامه نه.';

  @override
  String get emberUrnetworkPageUniqueExit => 'خروجی یکتا';

  @override
  String get emberUrnetworkPageUniqueExitUrPro => 'خروجی یکتا (UR Pro)';

  @override
  String get emberUrnetworkPageUrPro => 'UR Pro';

  @override
  String get emberUrnetworkPageUrnetwork => 'URnetwork';

  @override
  String get emberUrnetworkPageUrnetworkAnsweredInAn =>
      'URnetwork به‌شکلی غیرمنتظره پاسخ داد.';

  @override
  String get emberUrnetworkPageWaitingForAnExit => 'در انتظار یک خروجی';

  @override
  String get emberWarpSettingsPageAFreshWarpIdentity =>
      'یک هویت تازهٔ WARP ذخیره شد.';

  @override
  String get emberWarpSettingsPageAWarpIdentityIs =>
      'یک هویت WARP روی این دستگاه ذخیره شده است. هرگز بی‌صدا دوباره ثبت نمی‌شود — فقط دکمهٔ تمدید در زیر آن را جایگزین می‌کند.';

  @override
  String get emberWarpSettingsPageChainExitShaping => 'شکل‌دهی خروجی زنجیره';

  @override
  String get emberWarpSettingsPageCoreLogTail => 'گزارش هسته (دم)';

  @override
  String get emberWarpSettingsPageEchLookupResolverDoh =>
      'ریزولور جستجوی ECH (DoH)';

  @override
  String get emberWarpSettingsPageEmberwarpSettings => 'تنظیمات EmberWarp';

  @override
  String get emberWarpSettingsPageExitDialModeExact =>
      'حالت شماره‌گیری خروجی (متن دقیق)';

  @override
  String get emberWarpSettingsPageExitFinalmaskJson => 'finalmask خروجی (JSON)';

  @override
  String get emberWarpSettingsPageExitLocationEmptyAny =>
      'مکان خروجی (خالی = هر کدام)';

  @override
  String get emberWarpSettingsPageFragmentTheFirstFlight =>
      'تکه‌بندی اولین پرواز (H2)';

  @override
  String get emberWarpSettingsPageGatewayScan => 'اسکن درگاه';

  @override
  String get emberWarpSettingsPageGoolWgOverMasque => 'Gool (WG روی MASQUE)';

  @override
  String get emberWarpSettingsPageHttp2Tcp => 'HTTP/2 (TCP)';

  @override
  String get emberWarpSettingsPageInTunnelDnsEmpty =>
      'DNS داخل تونل (خالی = پیش‌فرض هسته)';

  @override
  String get emberWarpSettingsPageIpVersion => 'نسخهٔ IP';

  @override
  String get emberWarpSettingsPageKnownEndpoints => 'نقاط پایانی شناخته‌شده';

  @override
  String get emberWarpSettingsPageMasqueSni => 'SNI MASQUE';

  @override
  String get emberWarpSettingsPageMimMasqueOverMasque =>
      'MiM (MASQUE روی MASQUE)';

  @override
  String get emberWarpSettingsPageNoIdentityYetThe =>
      'هنوز هویتی نیست: اولین اتصال یکی را به‌صورت ناشناس با Cloudflare ثبت می‌کند.';

  @override
  String get emberWarpSettingsPagePinnedGatewayHostPort =>
      'درگاه سنجاق‌شده (host:port، خالی = اسکن)';

  @override
  String get emberWarpSettingsPagePinningSetsTheGateway =>
      'سنجاق کردن درگاه بالا را تنظیم می‌کند؛ پاک کردنش جستجو را به اسکن هسته برمی‌گرداند.';

  @override
  String get emberWarpSettingsPageQuicH3 => 'QUIC (H3)';

  @override
  String get emberWarpSettingsPageResetIdentity => 'بازنشانی هویت';

  @override
  String get emberWarpSettingsPageResetIdentity2 => 'هویت بازنشانی شود؟';

  @override
  String get emberWarpSettingsPageTheRenewalDidNot =>
      'تمدید کامل نشد — اتصال را بررسی کنید و دوباره تلاش کنید.';

  @override
  String get emberWarpSettingsPageTheSavedWarpIdentity =>
      'هویت ذخیره‌شدهٔ WARP دور انداخته می‌شود. اتصال بعدی یکی تازه ثبت می‌کند.';

  @override
  String get emberWarpSettingsPageTheUnderlayEveryV2ray =>
      'لایهٔ زیرینی که هر نشست V2Ray از طریق آن شماره‌گیری می‌کند. برای نشست بعدی اعمال می‌شود.';

  @override
  String get emberWarpSettingsPageTheseTwoShapeThe =>
      'این دو پرش خروجی را شکل می‌دهند وقتی EmberWarp به‌عنوان لایهٔ زیرین V2Ray اجرا می‌شود: گره خروجی پرشی است که واقعاً شماره‌گیری می‌کند. در حالت مستقل EmberWarp هیچ Xrayای در مسیر نیست، پس استراحت می‌کنند.';

  @override
  String get emberWarpSettingsPageWithEchOnThe =>
      'با روشن بودن ECH، جستجوی درگاه همیشه از یک ریزولور رمزگذاری‌شده استفاده می‌کند — هرگز DNS ساده نه.';

  @override
  String get emberWgScanPageConnecting => 'در حال اتصال…';

  @override
  String emberWgScanPageCurrentEndpoint(String address, String port) {
    return 'نقطهٔ پایانی کنونی: $address:$port';
  }

  @override
  String get emberWgScanPageDisconnectBeforeScanningThe =>
      'پیش از اسکن قطع کنید — کاوش‌ها باید مستقیم سفر کنند، نه از طریق تونل در حال اجرا.';

  @override
  String get emberWgScanPageEndpointScanningProbesCloudflare =>
      'اسکن نقاط پایانی نقاط پایانی WARP کلودفلر را می‌کاود — همتای این پیکربندی یک همتای WARP نیست، پس اسکن هرگز پاسخی برای آن نمی‌یابد.';

  @override
  String emberWgScanPageHandshakeMs(String latDigits) {
    return 'دست‌دهی $latDigits میلی‌ثانیه';
  }

  @override
  String get emberWgScanPageNoEndpointAnsweredThe =>
      'هیچ نقطهٔ پایانی به دست‌دهی پاسخ نداد. شاید شبکه WireGuard را پالایش می‌کند، یا نقاط پایانی نمونه‌گرفته پایین‌اند.';

  @override
  String emberWgScanPageProbedOfEndpoints(String latDigits, String latDigits2) {
    return '$latDigits از $latDigits2 نقاط پایانی کاویده شد…';
  }

  @override
  String get emberWgScanPageScanAgain => 'اسکن دوباره';

  @override
  String get emberWgScanPageScanEndpoints => 'اسکن نقاط پایانی';

  @override
  String get emberWgScanPageStartScan => 'شروع اسکن';

  @override
  String get emberWgScanPageThatEndpointAnsweredThe =>
      'آن نقطهٔ پایانی به اسکن پاسخ داد اما تونل شروع نشد — گزارش‌های هسته را بررسی کنید.';

  @override
  String get emberWgScanPageTheScanCouldNot =>
      'اسکن اجرا نشد. دوباره تلاش کنید.';

  @override
  String get emberWgScanPageTheScanSamplesEndpoints =>
      'اسکن از بازه‌های WARP کلودفلر نقاط پایانی را نمونه می‌گیرد و هر کدام را با یک دست‌دهی واقعی WireGuard با کلیدها و پارامترهای AmneziaWG خود این پیکربندی می‌کاود. فقط نقاط پایانی‌ای که به دست‌دهی پاسخ دهند فهرست می‌شوند، با زمان دست‌دهی.';

  @override
  String get emberWgScanPageThisConfigu2019sKeysOr =>
      'کلیدها یا مقادیر AmneziaWG این پیکربندی برای یک کاوش دست‌دهی قابل استفاده نبودند. ابتدا پیکربندی را در ویرایشگر بررسی کنید.';

  @override
  String emberWgScanPageWorkingEndpointTapOne(String latDigits, String value) {
    return '$latDigits نقطهٔ پایانی کارا$value — روی یکی بزنید تا استفاده شود و متصل شوید.';
  }

  @override
  String get emberWireguardPagesAddManually => 'افزودن دستی';

  @override
  String get emberWireguardPagesAllowedIps => 'IPهای مجاز';

  @override
  String get emberWireguardPagesAmneziawg20 => 'AmneziaWG 2.0';

  @override
  String get emberWireguardPagesAmneziawgFailedRunningPlain =>
      'AmneziaWG ناموفق بود — WireGuard ساده در حال اجراست';

  @override
  String get emberWireguardPagesAmneziawgRunsObfuscated =>
      'AmneziaWG — مبهم‌سازی‌شده اجرا می‌شود';

  @override
  String get emberWireguardPagesAppsAllAppsUse =>
      'برنامه‌ها: همهٔ برنامه‌ها از این تونل استفاده می‌کنند';

  @override
  String emberWireguardPagesAppsAppsBypassThis(String latDigits) {
    return 'برنامه‌ها: $latDigits برنامه این تونل را دور می‌زنند';
  }

  @override
  String emberWireguardPagesAppsOnlySelectedApps(String latDigits) {
    return 'برنامه‌ها: فقط $latDigits برنامهٔ انتخاب‌شده از این تونل استفاده می‌کنند';
  }

  @override
  String get emberWireguardPagesBringYourOwnConfig =>
      'پیکربندی خودتان را بیاورید';

  @override
  String get emberWireguardPagesCarriesThePeeru2019sUdp =>
      'UDP همتا را داخل یک تونل WebSocket (wstunnel) حمل می‌کند — برای شبکه‌هایی که نقطهٔ پایانی WireGuard مسدود است اما یک نقطهٔ پایانی ws/wss عبور می‌کند. یک سرور wstunnel باید در سمت دیگر اجرا شود؛ به همتای واقعی شماره‌گیری می‌کند. برای پیکربندی‌های WireGuard روی موتور V2Ray اعمال می‌شود؛ نشست‌های موتور AmneziaWG پیچیده نمی‌شوند.';

  @override
  String get emberWireguardPagesConfigFileSaved => 'فایل پیکربندی ذخیره شد';

  @override
  String emberWireguardPagesConnected(String displayName) {
    return 'متصل: $displayName';
  }

  @override
  String get emberWireguardPagesCopyAConfFileu2019s =>
      'ابتدا متن یک فایل .conf را کپی کنید، سپس روی واردات بزنید';

  @override
  String get emberWireguardPagesCopyAWireguardLink =>
      'ابتدا یک پیوند wireguard:// را کپی کنید، سپس روی واردات بزنید';

  @override
  String get emberWireguardPagesCouldNotReadThat => 'آن فایل خوانده نشد';

  @override
  String get emberWireguardPagesCouldNotReadThe => 'کلیپ‌بورد خوانده نشد';

  @override
  String emberWireguardPagesDelete(String displayName) {
    return '$displayName حذف شود؟';
  }

  @override
  String emberWireguardPagesEndpoint(String address, String port) {
    return 'نقطهٔ پایانی $address:$port';
  }

  @override
  String get emberWireguardPagesEngineWireguard => 'موتور · WIREGUARD';

  @override
  String get emberWireguardPagesEnterTheWstunnelServer =>
      'URL سرور wstunnel را وارد کنید.';

  @override
  String emberWireguardPagesExit(String value) {
    return 'خروجی: $value';
  }

  @override
  String emberWireguardPagesExit2(String exitIp, String value) {
    return 'خروجی $exitIp$value';
  }

  @override
  String get emberWireguardPagesExitUnverified => 'خروجی: تأییدنشده';

  @override
  String get emberWireguardPagesExitVerifiedThroughThe =>
      'خروجی از طریق تونل تأیید شد';

  @override
  String get emberWireguardPagesExportConf => 'خروجی .conf';

  @override
  String get emberWireguardPagesFindAFasterEndpoint =>
      'یافتن نقطهٔ پایانی سریع‌تر';

  @override
  String emberWireguardPagesHandshakeSAgo(String latDigits) {
    return 'دست‌دهی $latDigits ثانیه پیش';
  }

  @override
  String get emberWireguardPagesHowItRuns => 'چگونه اجرا می‌شود';

  @override
  String get emberWireguardPagesImportConfFile => 'وارد کردن فایل .conf';

  @override
  String get emberWireguardPagesImportFile => 'وارد کردن فایل';

  @override
  String emberWireguardPagesImportedConfig(
    String latDigits,
    String value,
    String value2,
    String value3,
    String value4,
  ) {
    return '$latDigits پیکربندی$value$value2$value3$value4 وارد شد';
  }

  @override
  String emberWireguardPagesImportedConfig2(String latDigits, String value) {
    return '$latDigits پیکربندی$value وارد شد';
  }

  @override
  String get emberWireguardPagesJ1J3NotSupported =>
      'J1 تا J3 توسط این موتور پشتیبانی نمی‌شوند — نادیده گرفته شدند';

  @override
  String get emberWireguardPagesLastHandshake => 'آخرین دست‌دهی';

  @override
  String get emberWireguardPagesLinkCopied => 'پیوند کپی شد';

  @override
  String get emberWireguardPagesNameForTheImported =>
      'نام برای پیکربندی واردشده';

  @override
  String get emberWireguardPagesNoHandshakeYetThe =>
      'هنوز دست‌دهی‌ای نیست — همتا پاسخ نداده است.';

  @override
  String get emberWireguardPagesNoPeerOfThis =>
      'هیچ همتای این پیکربندی ترافیکی عبور نداد — شاید نقاط پایانی پالایش شده‌اند یا پایین‌اند';

  @override
  String get emberWireguardPagesNoResponseYet => 'هنوز پاسخی نیست';

  @override
  String get emberWireguardPagesNoWireguardConfigsYet =>
      'هنوز پیکربندی WireGuardای نیست — یک فایل .conf یا یک پیوند wireguard:// را در پنل پیکربندی‌ها وارد کنید.';

  @override
  String get emberWireguardPagesNothingHereYetImport =>
      'هنوز چیزی اینجا نیست. یک فایل .conf از حافظه وارد کنید یا متنش را بچسبانید؛ چند همتا در یک فایل یک گروه جایگزین می‌شوند.';

  @override
  String get emberWireguardPagesNothingImportableInThe =>
      'چیز قابل وارداتی در کلیپ‌بورد نیست';

  @override
  String get emberWireguardPagesPasteConf => 'چسباندن .conf';

  @override
  String get emberWireguardPagesPasteLink => 'چسباندن پیوند';

  @override
  String emberWireguardPagesPeersFallbackOn(String latDigits) {
    return '$latDigits همتا · جایگزینی روشن';
  }

  @override
  String get emberWireguardPagesPing => 'پینگ —';

  @override
  String get emberWireguardPagesPingFailed => 'پینگ ناموفق بود';

  @override
  String emberWireguardPagesPingMs(String latDigits) {
    return 'پینگ ${latDigits}ms';
  }

  @override
  String get emberWireguardPagesSAgo => 'ثانیه پیش';

  @override
  String get emberWireguardPagesSaveUrl => 'ذخیرهٔ URL';

  @override
  String get emberWireguardPagesScanCloudflareWarpEndpoints =>
      'نقاط پایانی WARP کلودفلر را با دست‌دهی خود این پیکربندی اسکن کنید.';

  @override
  String get emberWireguardPagesScanQr => 'اسکن QR';

  @override
  String get emberWireguardPagesSelectAWireguardConfig =>
      'ابتدا یک پیکربندی WireGuard انتخاب کنید، سپس برای سریع‌ترین نقطهٔ پایانی‌اش اسکن کنید.';

  @override
  String get emberWireguardPagesSessionsForwardThroughThis =>
      'نشست‌ها از طریق این سرور فوروارد می‌شوند.';

  @override
  String get emberWireguardPagesThatFileIsNot =>
      'آن فایل یک پیکربندی معتبر WireGuard نیست';

  @override
  String get emberWireguardPagesThatFileIsToo =>
      'آن فایل برای واردات خیلی بزرگ است (حداکثر 256 KB)';

  @override
  String get emberWireguardPagesThatTextIsNot =>
      'آن متن یک پیکربندی WireGuard نیست — بخش [Interface] ندارد';

  @override
  String get emberWireguardPagesTheUrlMustStart =>
      'URL باید با ws:// یا wss:// شروع شود — چیزی ذخیره نشد.';

  @override
  String get emberWireguardPagesTheUrlMustStart2 =>
      'URL باید با ws:// یا wss:// شروع شود.';

  @override
  String get emberWireguardPagesThisRemovesTheConfig =>
      'این کار پیکربندی و مجموع ترافیک ذخیره‌شده‌اش را حذف می‌کند. اگر متصل باشد، ابتدا قطع می‌شود.';

  @override
  String get emberWireguardPagesTrafficIsFlowing => 'ترافیک در جریان است';

  @override
  String get emberWireguardPagesTunnelIsUpBut =>
      'تونل برقرار است، اما همتا هنوز پاسخ نداده است — ترافیکی عبور نکرده و خروجی تأییدنشده است.';

  @override
  String emberWireguardPagesTunnelUp(String displayName) {
    return 'تونل برقرار: $displayName';
  }

  @override
  String get emberWireguardPagesWireguard => 'WireGuard';

  @override
  String emberWireguardPagesWireguardConfigInThe(
    String latDigits,
    String value,
  ) {
    return '$latDigits پیکربندی WireGuard$value در فروشگاه';
  }

  @override
  String emberWireguardPagesWireguardConfigPickOne(
    String latDigits,
    String value,
  ) {
    return '$latDigits پیکربندی WireGuard$value — یکی را در پنل پیکربندی‌ها انتخاب کنید.';
  }

  @override
  String get emberWireguardPagesWireguardConfigurations =>
      'پیکربندی‌های WireGuard';

  @override
  String get emberWireguardPagesWireguardOverWebsocket =>
      'WireGuard روی WebSocket';

  @override
  String get emberWireguardPagesWireguardRidesTheV2ray =>
      'WireGuard روی هستهٔ موتور V2Ray به‌عنوان یک خروجی سوار می‌شود — همان تونل، آمار و مسیریابی همهٔ پیکربندی‌های دیگر. پیکربندی با چند همتا آن‌ها را به ترتیب امتحان می‌کند تا یکی ترافیک عبور دهد (جایگزینی همتا). پیکربندی با پارامترهای AmneziaWG به‌جای آن روی موتور AmneziaWG امبر اجرا می‌شود و مبهم‌سازی واقعاً اعمال می‌شود؛ همتایی که تونل مبهم‌سازی‌شده به آن نرسد به WireGuard ساده برمی‌گردد.';

  @override
  String get emberWireguardPagesWstunnelServerUrl => 'URL سرور wstunnel';

  @override
  String get emberWireguardPagesYourOwnConfigsNo =>
      'پیکربندی‌های خودتان، بدون حساب';

  @override
  String get emberMozillaBootstrapOff => 'خاموش';

  @override
  String get emberMozillaBootstrapDirect => 'مستقیم';

  @override
  String get emberPsiphonPagesAutoFrontedAndPlain =>
      'خودکار — پله‌های جبهه‌دار و ساده یکی‌درمیان';

  @override
  String get emberPsiphonPagesBridgesOnlyNoPlain =>
      'فقط پل‌ها — بدون پلهٔ مستقیم ساده';

  @override
  String get emberPsiphonPagesNoBridgesDirectAnd =>
      'بدون پل — فقط مستقیم و رله‌شده';

  @override
  String get emberWireguardPagesImportNoteAwg =>
      ' — پارامترهای AmneziaWG یافت شد: با مبهم‌سازی AmneziaWG اجرا می‌شود (اگر تونل مبهم‌سازی‌شده به سرور نرسد به WireGuard ساده برمی‌گردد)';

  @override
  String get emberWireguardPagesImportNoteJ =>
      ' — توجه: پارامترهای J1 تا J3 توسط این موتور پشتیبانی نمی‌شوند و نادیده گرفته می‌شوند';

  @override
  String emberWireguardPagesImportNoteFamily(String familyNote) {
    return ' — توجه: $familyNote';
  }

  @override
  String emberLanternServersLine(String latDigits, String mode) {
    return '$latDigits سرور · $mode';
  }

  @override
  String get emberLanternModePrivate => 'خصوصی';

  @override
  String get emberLanternModeAutomatic => 'خودکار';

  @override
  String get emberLanternModePinned => 'سنجاق‌شده';

  @override
  String get emberOpenvpnPagesNoCleanStop => ' (توقف تمیز نبود)';

  @override
  String get emberPsiphonPagesAStation => 'یک ایستگاه';

  @override
  String get emberAccountsAddAnyway => 'به‌هرحال اضافه کن';

  @override
  String get emberAccountsUnencryptedSubscription => 'اشتراک رمزگذاری‌نشده';

  @override
  String get emberBatteryReportLoading => 'در حال بارگذاری…';

  @override
  String get emberEmergencyConnectionReset => 'اتصال بازنشانی شد';

  @override
  String get emberEmergencyNoRoute => 'مسیری نیست';

  @override
  String get emberEmergencyTimedOut => 'مهلت تمام شد';

  @override
  String get emberEmergencyTryWarp => 'WARP را امتحان کن';

  @override
  String emberFastestPruneSheetAndMore(String keptNames, String latDigits) {
    return '$keptNames · و $latDigits دیگر';
  }

  @override
  String emberFastestPruneSheetConfigs(String scopeName, String latDigits) {
    return '$scopeName · $latDigits پیکربندی';
  }

  @override
  String emberFastestPruneSheetConfigs2(String latDigits) {
    return '$latDigits پیکربندی';
  }

  @override
  String emberFastestPruneSheetIsTheActiveConfig(
    String value,
    String latDigits,
  ) {
    return '«$value» پیکربندی فعال است — می‌ماند حتی با این‌که بیرون از سریع‌ترین $latDigits است.';
  }

  @override
  String get emberFastestPruneSheetKeepOnlyTheFastest =>
      'فقط سریع‌ترین‌ها بمانند';

  @override
  String get emberFastestPruneSheetNoTestResultsYet =>
      'هنوز نتیجهٔ آزمونی در این دامنه نیست — ابتدا آزمون همه را اجرا کنید تا هر پیکربندی سنجیده شود. هرس بدون نتیجه پیکربندی‌ها را کورکورانه حذف می‌کند.';

  @override
  String emberFastestPruneSheetOfThemNeverTested(String latDigits) {
    return '$latDigits از آن‌ها هرگز آزموده نشده‌اند';
  }

  @override
  String emberFastestPruneSheetOnlyConfigsInThis(
    String latDigits,
    String latDigits2,
  ) {
    return 'فقط $latDigits پیکربندی در این دامنه — هم‌اکنون در سریع‌ترین $latDigits2 هستند.';
  }

  @override
  String emberFastestPruneSheetOnlyOfConfigsHave(
    String latDigits,
    String latDigits2,
    String latDigits3,
  ) {
    return 'فقط $latDigits از $latDigits2 پیکربندی نتیجهٔ آزمون دارند — سریع‌ترین $latDigits3 را نمی‌توان فقط از آن انتخاب کرد. ابتدا آزمون همه را اجرا کنید تا بقیه سنجیده شوند.';
  }

  @override
  String emberFastestPruneSheetOnlyTestedConfigsCan(String latDigits) {
    return 'فقط $latDigits پیکربندی آزموده‌شده می‌توانند بمانند — بقیه در کشورهای حذف‌شده خارج می‌شوند، پس چیزی برای هرس نیست.';
  }

  @override
  String emberFastestPruneSheetRemove(String latDigits) {
    return 'حذف $latDigits';
  }

  @override
  String get emberFastestPruneSheetRunTestAll => 'اجرای آزمون همه';

  @override
  String emberFastestPruneSheetThisDeletesTheRemoved(String value) {
    return 'این کار پروفایل‌های حذف‌شده را از این دستگاه حذف می‌کند و برگشت‌ناپذیر است.$value';
  }

  @override
  String get emberLeakTestPageCannotBeMeasuredFrom =>
      'از برنامه قابل اندازه‌گیری نیست: فقط ریزولور می‌داند از کجا پاسخ می‌دهد. آنچه برنامه کنترل می‌کند این است که کدام ریزولور استفاده شود (بالا).';

  @override
  String emberLeakTestPageCheckWhetherThisResolver(String dnsEndpoint) {
    return '$dnsEndpoint — بررسی کنید آیا این ریزولور از طریق تونل رسیده می‌شود.';
  }

  @override
  String get emberLeakTestPageCouldNotBeRead =>
      'هنوز برای این موتور خوانده نشد — چند ثانیه به نشست بدهید.';

  @override
  String get emberLeakTestPageDnsCountryVsExit =>
      'کشور DNS در برابر کشور خروجی';

  @override
  String get emberLeakTestPageEncryptCopy => 'رمزگذاری و کپی';

  @override
  String get emberLeakTestPageEncryptDiagnostics => 'رمزگذاری عیب‌یابی';

  @override
  String get emberLeakTestPageEncryptedDiagnosticsCopiedThe =>
      'عیب‌یابی رمزگذاری‌شده کپی شد — گذرواژه تنها راه بازگشت است؛ Ember آن را نگه نمی‌دارد.';

  @override
  String get emberLeakTestPageExitCountry => 'کشور خروجی';

  @override
  String get emberLeakTestPageExitIp => 'IP خروجی';

  @override
  String get emberLeakTestPageExportEncrypted => 'خروجی رمزگذاری‌شده';

  @override
  String get emberLeakTestPageExportLog => 'خروجی گزارش';

  @override
  String get emberLeakTestPageLiveJournal => 'ژورنال زنده';

  @override
  String get emberLeakTestPageNotReadYet => 'هنوز خوانده نشده است.';

  @override
  String get emberLeakTestPageNothingIsConnectedConnect =>
      'چیزی متصل نیست — ابتدا متصل شوید، سپس آزمون را اجرا کنید.';

  @override
  String get emberLeakTestPageRepeatThePassword => 'گذرواژه را تکرار کنید';

  @override
  String get emberLeakTestPageRunAgain => 'اجرای دوباره';

  @override
  String get emberLeakTestPageRunAllChecks => 'اجرای همهٔ بررسی‌ها';

  @override
  String emberLeakTestPageTheAddressTheInternet(String exitIp) {
    return '$exitIp — نشانی‌ای که اینترنت می‌بیند. Ember خوانش پیش از VPN از نشانی واقعی شما ندارد تا با آن مقایسه کند، پس این ردیف نمی‌تواند ثابت کند تونل شما را حمل می‌کند.';
  }

  @override
  String get emberLeakTestPageTheInAppWebrtc =>
      'کاوش WebRTC داخلی هیچ کاندیدای هاست ICEای جمع نکرد — WebRTC هم‌اکنون از داخل برنامه هیچ نشانی محلی‌ای آشکار نمی‌کند.';

  @override
  String emberLeakTestPageTheInAppWebrtc2(String length, String value) {
    return 'کاوش WebRTC داخلی $length کاندیدای هاست ICE دید: $value. نشانی خود رابط تونل اینجا انتظار می‌رود؛ یک نشانی از LAN خانه یا دفتر شما در این فهرست همان چیزی است که یک نشت WebRTC برای صفحه‌ای که می‌پرسد به نظر می‌رسد.';
  }

  @override
  String get emberLeakTestPageThePasswordsDoNot => 'گذرواژه‌ها تطابق نمی‌کنند.';

  @override
  String get emberLeakTestPageThisEngineManagesIts =>
      'این موتور DNS خودش را مدیریت می‌کند؛ برنامه نمی‌تواند ببیند کدام ریزولور پاسخ می‌دهد.';

  @override
  String emberLeakTestPageThisSessionIsConfigured(String dnsEndpoint) {
    return '$dnsEndpoint — این نشست پیکربندی شده تا از طریق تونل، رمزگذاری‌شده، به ریزولورش برسد. این پیکربندی است؛ برنامه نمی‌تواند خود پرس‌وجوها را تماشا کند.';
  }

  @override
  String get emberLeakTestPageUseAtLeast8 => 'دست‌کم از 8 نویسه استفاده کنید.';

  @override
  String get emberLeakTestPageWebrtcInAppProbe => 'WebRTC (کاوش داخلی)';

  @override
  String get emberLeakTestPageWebrtcLivesInBrowsers =>
      'WebRTC در مرورگرها و برنامه‌های تماس زندگی می‌کند، نه در تونل — برنامه نمی‌تواند آن را بسنجد. هنگام اتصال، یک صفحهٔ آزمون نشت مرورگر نشان می‌دهد WebRTC چه آشکار می‌کند؛ با VPN برقرار باید IP خروجی را نشان دهد، نه مال واقعی شما را.';

  @override
  String get emberLeakTestPageWhatTheOutsideWorld =>
      'آنچه دنیای بیرون وقتی متصل‌اید می‌بیند — و آنچه هیچ برنامه‌ای نمی‌تواند از خود گوشی بسنجد.';

  @override
  String get emberLicensesPageCcBySa4 => 'CC BY-SA 4.0';

  @override
  String get emberLicensesPageDnsttClient => 'مشتری dnstt';

  @override
  String get emberLicensesPageEmberwarpCore => 'هستهٔ EmberWarp';

  @override
  String get emberLicensesPageGeoipDataNotice => 'اطلاعیهٔ دادهٔ GeoIP';

  @override
  String get emberLicensesPageGnuAfferoGeneralPublic =>
      'GNU Affero General Public License 3.0';

  @override
  String get emberLicensesPageGnuAgpl30 => 'GNU AGPL-3.0';

  @override
  String get emberLicensesPageGnuGpl30 => 'GNU GPL-3.0';

  @override
  String get emberLicensesPageGnuGpl302 => 'GNU GPL-3.0-or-later';

  @override
  String get emberLicensesPageMitLicense => 'مجوز MIT';

  @override
  String get emberLicensesPageMozillaPublicLicense2 =>
      'Mozilla Public License 2.0';

  @override
  String get emberLicensesPageOfflineCountryDataV2fly =>
      'دادهٔ آفلاین کشور (v2fly/geoip)';

  @override
  String get emberLicensesPageOpenvpn3Core => 'هستهٔ OpenVPN3';

  @override
  String get emberLicensesPagePsiphonCore => 'هستهٔ Psiphon';

  @override
  String get emberLicensesPagePublicDomainCc0 => 'Public domain (CC0)';

  @override
  String get emberLicensesPageReadTheAgpl3 => 'خواندن متن AGPL-3.0';

  @override
  String get emberLicensesPageReadTheCcBy => 'خواندن متن CC BY-SA 4.0';

  @override
  String get emberLicensesPageReadTheDataNotice => 'خواندن اطلاعیهٔ داده';

  @override
  String get emberLicensesPageReadTheGpl3 => 'خواندن متن GPL-3.0';

  @override
  String get emberLicensesPageReadTheMitText => 'خواندن متن MIT';

  @override
  String get emberLicensesPageShirokhorshidBootstrap =>
      'راه‌اندازی Shirokhorshid';

  @override
  String get emberLicensesPageSourceErebeWstunnel => 'منبع: erebe/wstunnel';

  @override
  String get emberLicensesPageSourceMatinsenpaiSenpaiscanner =>
      'منبع: matinsenpai/senpaiscanner';

  @override
  String get emberLicensesPageSourceMygodDnstt => 'منبع: Mygod/dnstt';

  @override
  String get emberLicensesPageSourceOpenvpnOpenvpn3 => 'منبع: OpenVPN/openvpn3';

  @override
  String get emberLicensesPageSourcePatternihaAether =>
      'منبع: patterniha/Aether';

  @override
  String get emberLicensesPageSourcePsiphonLabsPsiphon =>
      'منبع: Psiphon-Labs/psiphon-tunnel-core';

  @override
  String get emberLicensesPageSourceShirokhorshidShirokhorshidAndroid =>
      'منبع: shirokhorshid/shirokhorshid-android';

  @override
  String get emberLicensesPageSourceV2flyGeoip => 'منبع: v2fly/geoip';

  @override
  String get emberLicensesPageSourceWgtunnelAndroid => 'منبع: wgtunnel/android';

  @override
  String get emberLicensesPageSourceWgtunnelCore => 'منبع: wgtunnel/core';

  @override
  String get emberLicensesPageSourceXtlsXrayCore => 'منبع: XTLS/Xray-core';

  @override
  String get emberLicensesPageTheAmneziawgEngineThe =>
      'موتور AmneziaWG: بک‌اند تونل، پل JNI اندروید آن و تجزیه‌گر پیکربندی‌اش، از پروژهٔ WG Tunnel توسط Zane Schepke و مشارکت‌کنندگان. کتابخانهٔ تونل آن روی amneziawg-go توسط تیم Amnezia VPN ساخته شده است (مجوز MIT)، تجزیه‌گر پیکربندی‌اش یک پیاده‌سازی Curve25519 را جاسازی می‌کند (مجوز Apache 2.0)، و بک‌اند به hev-socks5-tunnel پیوند می‌خورد، Copyright (c) hev و مشارکت‌کنندگان (مجوز MIT)، طبق فایل NOTICE هسته.';

  @override
  String get emberLicensesPageTheDnsttUnderlayu2019sTunnel =>
      'مشتری تونل لایهٔ زیرین DNSTT، توسط David Fifield و مشارکت‌کنندگان — انتقال تونل DNS برای زنجیرهٔ V2Ray.';

  @override
  String get emberLicensesPageTheLicenseTextCould => 'متن مجوز بارگذاری نشد.';

  @override
  String get emberLicensesPageTheNoticeTextCould => 'متن اطلاعیه بارگذاری نشد.';

  @override
  String get emberLicensesPageTheOfflineCountryTables =>
      'جدول‌های آفلاین کشور که برنامه وقتی یک جستجوی خروجی نمی‌تواند کشوری را نام ببرد مشورت می‌کند: اقتباس‌شده از نسخهٔ v2fly/geoip 202610050438 — بازه‌های کشور به بازه‌های IP مرتب و ادغام‌شده تبدیل شده‌اند، با گروه‌های خصوصی، آزمایشی و نامشخص حذف‌شده. پروژهٔ v2fly همچنین دادهٔ رایگان مکان‌یابی IP توسط DB-IP را اعتبار می‌دهد (CC BY 4.0).';

  @override
  String get emberLicensesPageTheOpenvpnEngineS =>
      'هستهٔ پروتکل موتور OpenVPN.';

  @override
  String get emberLicensesPageTheOptionalShiroBootstrap =>
      'راه‌اندازی اختیاری Shiro در تنظیمات Psiphon: راه‌اندازی شریک عمومی از پروژهٔ Shirokhorshid (Shirokhorshid/MehrON) — مجموعه هویت، فهرست سرور جاسازی‌شده و بازنویسی‌های جبهه‌سازی، فقط وقتی کلید روشن است استفاده می‌شود.';

  @override
  String get emberLicensesPageThePsiphonEngineu2019sTunnel =>
      'هستهٔ تونل موتور Psiphon (psiphon-tunnel-core، توسط Psiphon Inc. و مشارکت‌کنندگان)، از طریق کتابخانهٔ میزبان اندروید آن اجرا می‌شود.';

  @override
  String get emberLicensesPageTheSenpaiEndpointScanner =>
      'اسکنر نقطهٔ پایانی Senpai در آزمایشگاه DPI، توسط matinsenpai و مشارکت‌کنندگان — باینری بدون تغییر از نسخهٔ LML ارسال می‌شود، تحت مجوز MIT.';

  @override
  String get emberLicensesPageTheV2rayEngineWith =>
      'موتور V2Ray، با پچ‌های dialMode / Finalmask / +one از فورک patterniha از XTLS/Xray-core.';

  @override
  String get emberLicensesPageTheWarpEngineIs =>
      'موتور WARP از مشتری Aether توسط patterniha ساخته شده است (منبع در کامیت d58f9d5)، با نامی تازه چنان‌که سیاست علامت تجاری آن می‌خواهد. تحت AGPL، منبع متناظر کامل در پیوند زیر در دسترس است و متن کامل مجوز با برنامه ارسال می‌شود.';

  @override
  String get emberLicensesPageTheWireguardOverWebsocket =>
      'فورواردکنندهٔ WireGuard روی WebSocket، توسط erebe و مشارکت‌کنندگان.';

  @override
  String get emberLicensesPageWgTunnelBackend => 'بک‌اند WG Tunnel';

  @override
  String get emberLicensesPageWstunnelClient => 'مشتری wstunnel';

  @override
  String get emberLicensesPageXrayCorePatched => 'هستهٔ Xray (پچ‌شده)';

  @override
  String get emberPairingAllCodesReceivedEnter =>
      'همهٔ کدها دریافت شدند — گذرواژه را وارد کنید.';

  @override
  String get emberPairingClearedPointTheCamera =>
      'پاک شد — دوربین را به کدهای انتقال نشانه بگیرید.';

  @override
  String emberPairingCodeOfScanThem(String value, String length) {
    return 'کد $value از $length — آن‌ها را به هر ترتیبی روی دستگاه دیگر اسکن کنید.';
  }

  @override
  String get emberPairingCreateTransferCodes => 'ساختن کدهای انتقال';

  @override
  String get emberPairingFromGallery => 'از گالری';

  @override
  String emberPairingGotOfCodes(String received, String total) {
    return '$received از $total کد گرفته شد…';
  }

  @override
  String get emberPairingNoTransferCodeFound =>
      'کد انتقالی در آن تصویر یافت نشد.';

  @override
  String get emberPairingPointTheCameraAt =>
      'دوربین را به کدهای انتقال نشانه بگیرید.';

  @override
  String get emberPairingSendToAnotherDevice => 'فرستادن به دستگاه دیگر';

  @override
  String get emberPairingStartOver => 'از نو شروع';

  @override
  String emberPairingThatCodeBelongsTo(String received, String total) {
    return 'آن کد متعلق به یک انتقال دیگر است ($received از $total اینجا جمع شده). از نو شروع کنید تا آن یکی را به‌جایش دریافت کنید';
  }

  @override
  String get emberPairingThatPayloadIsNot => 'آن محموله یک پشتیبان Ember نیست.';

  @override
  String get emberPairingTheSavedDataCould =>
      'دادهٔ ذخیره‌شده خوانده نشد، پس چیزی برای فرستادن نیست.';

  @override
  String get emberPairingTransferPassword => 'گذرواژهٔ انتقال';

  @override
  String emberPairingTransferredConfigsSubscriptions(
    String profiles,
    String subscriptions,
    String value,
    String value2,
    String value3,
  ) {
    return 'منتقل شد: $profiles پیکربندی، $subscriptions اشتراک$value$value2$value3';
  }

  @override
  String get emberPairingUseAPasswordOf =>
      'از گذرواژه‌ای با دست‌کم 4 نویسه استفاده کنید.';

  @override
  String get emberPairingWrongPasswordOrThe =>
      'گذرواژهٔ اشتباه، یا کدها آسیب دیده‌اند.';

  @override
  String get emberPairingYourConfigsAndSubscriptions =>
      'پیکربندی‌ها و اشتراک‌های شما با گذرواژه‌ای که فقط شما می‌دانید مهر شده‌اند — کدهای QR به‌تنهایی چیزی آشکار نمی‌کنند. روی دستگاه دیگر: تنظیمات ← بازیابی ← دریافت از دستگاه دیگر.';

  @override
  String get emberQrPagesCouldNotImportThat => 'آن متن وارد نشد.';

  @override
  String get emberQrPagesCouldNotReadThat => 'آن فایل خوانده نشد.';

  @override
  String emberQrPagesEmberImportFailed(String first) {
    return 'واردات Ember ناموفق بود: $first';
  }

  @override
  String get emberQrPagesImportFromAFile => 'وارد کردن از یک فایل';

  @override
  String get emberQrPagesNoQrCodeFound => 'کد QRای در آن تصویر یافت نشد';

  @override
  String get emberQrPagesNoteThisLinkWas =>
      'توجه: این پیوند از انقضایش گذشته بود — به‌هرحال وارد شد (انقضا توصیه‌ای است).';

  @override
  String get emberQrPagesPointTheCameraAt =>
      'دوربین را به یک کد QR نشانه بگیرید — یک پیوند پیکربندی یا یک URL اشتراک.';

  @override
  String get emberQrPagesScanWithEmberOn =>
      'با Ember روی دستگاه دیگر اسکن کنید تا این اشتراک آنجا اضافه شود.';

  @override
  String emberQrPagesSubscriptionAddedConfig(
    String name,
    String configs,
    String value,
  ) {
    return 'اشتراک «$name» اضافه شد ($configs پیکربندی$value)';
  }

  @override
  String get emberQrPagesThatPasswordDidNot =>
      'آن گذرواژه پیوند محافظت‌شده را باز نکرد.';

  @override
  String get emberQrPagesThisShareLinkIs =>
      'این پیوند اشتراک با یک گذرواژه محافظت شده است.';

  @override
  String get emberQrPagesThisSubscriptionAddressUses =>
      'این نشانی اشتراک از http ساده استفاده می‌کند، نه https. خود نشانی یک کلید خصوصی است و هر کسی در مسیر شبکه می‌تواند آن و پیکربندی‌هایی را که برمی‌گرداند بخواند یا جایگزین کند. فقط اگر به این شبکه اعتماد دارید اضافه کنید.';

  @override
  String get emberQrPagesTorchOff => 'چراغ خاموش';

  @override
  String get emberQrPagesTorchOn => 'چراغ روشن';

  @override
  String get emberQrPagesUnlock => 'باز کردن';

  @override
  String get emberRecycleBinPageDeletePermanently => 'برای همیشه حذف شود؟';

  @override
  String get emberRecycleBinPageDeletePermanently2 => 'حذف برای همیشه';

  @override
  String emberRecycleBinPageDeletedConfig(String latDigits, String value) {
    return '$latDigits پیکربندی حذف‌شده$value';
  }

  @override
  String get emberRecycleBinPageNothingHereConfigsYou =>
      'چیزی اینجا نیست. پیکربندی‌هایی که از یک اشتراک حذف می‌کنید اینجا منتظر می‌مانند تا بازیابی یا برای همیشه حذفشان کنید.';

  @override
  String get emberRecycleBinPageRecentlyDeleted => 'اخیراً حذف‌شده‌ها';

  @override
  String get emberRecycleBinPageRestore => 'بازیابی';

  @override
  String get emberRecycleBinPageRestoringAConfigBrings =>
      'بازیابی یک پیکربندی آن را مستقیم برمی‌گرداند. ورودی‌های حذف‌شده پیش از این ساخت دفعهٔ بعدی که اشتراکشان تازه شود برمی‌گردند.';

  @override
  String emberRecycleBinPageWillLeaveThisList(String label, String name) {
    return '$label برای همیشه از این فهرست می‌رود. همچنان حذف‌شده می‌ماند — یک تازه‌سازی $name آن را برنمی‌گرداند — اما هرگز نمی‌تواند از اینجا بازیابی شود.';
  }

  @override
  String get emberRuleBuilderPageSave => 'ذخیره';

  @override
  String get emberSmartGroupsPageASmartGroupGathers =>
      'یک گروه هوشمند پیکربندی‌هایی را که یک قاعده تطابق می‌کند در یک بخش از فهرست پیکربندی جمع می‌کند. یک پیکربندی اشتراکش را هم نگه می‌دارد — گروه یک خانهٔ دوم است، نه یک جابه‌جایی.';

  @override
  String emberSmartGroupsPageConfig(String _memberCount, String _memberCount2) {
    return '$_memberCount پیکربندی$_memberCount2';
  }

  @override
  String get emberSmartGroupsPageGroupNameOptional => 'نام گروه (اختیاری)';

  @override
  String get emberSmartGroupsPageNoRulesYetAdd =>
      'هنوز قاعده‌ای نیست. یکی اضافه کنید — مثلاً همهٔ پیکربندی‌های VLESS، یا هر پیکربندی زیر 150 میلی‌ثانیه.';

  @override
  String get emberSmartGroupsPageProtocolVlessVmessTrojan =>
      'پروتکل (vless, vmess, trojan, …)';

  @override
  String get emberSmartGroupsPageTextToMatch => 'متن برای تطابق';

  @override
  String get emberSniSpoofPageAddARule => 'افزودن یک قاعده';

  @override
  String get emberSniSpoofPageDeleteRule => 'حذف قاعده';

  @override
  String get emberSniSpoofPageEditRule => 'ویرایش قاعده';

  @override
  String get emberTrafficHistoryPage24Hours => '24 ساعت';

  @override
  String get emberTrafficHistoryPage7Days => '7 روز';

  @override
  String get emberTrafficHistoryPageDeletedConfig => 'پیکربندی حذف‌شده';

  @override
  String emberTrafficHistoryPageInTheLast(String formatBytes, String label) {
    return '$formatBytes در $label اخیر';
  }

  @override
  String get emberTrafficHistoryPageNothingRecordedYetTraffic =>
      'هنوز چیزی ثبت نشده است. ترافیک وقتی کلید تاریخچهٔ ترافیک روشن است و یک نشست داده جابه‌جا می‌کند ثبت می‌شود؛ نشست‌های قدیمی‌تر هرگز ثبت نشدند.';

  @override
  String emberTrafficHistoryPageUpDown(
    String formatBytes,
    String formatBytes2,
  ) {
    return 'آپلود $formatBytes · دانلود $formatBytes2';
  }

  @override
  String get emberXrayLogsPageAppliesOnTheNext => 'در اتصال بعدی اعمال می‌شود.';

  @override
  String get emberXrayLogsPageClearAllCoreLogs =>
      'همهٔ گزارش‌های هسته پاک شوند؟ این کار برگشت‌ناپذیر است.';

  @override
  String get emberXrayLogsPageCoreLogLevel => 'سطح گزارش هسته';

  @override
  String get emberXrayLogsPageDraftRule => 'پیش‌نویس قاعده';

  @override
  String get emberXrayLogsPageEmberDiagnosticsBundle => 'بستهٔ عیب‌یابی امبر';

  @override
  String get emberXrayLogsPageNoLogsYet => 'هنوز گزارشی نیست';

  @override
  String get emberXrayLogsPageNoTargetFoundIn => 'هدفی در آن خط یافت نشد.';

  @override
  String get emberXrayLogsPagePasteALogLine => 'یک خط گزارش بچسبانید';

  @override
  String get emberXrayLogsPageRuleFromLogLine => 'قاعده از خط گزارش';

  @override
  String get emberXrayLogsPageRuleSavedVisualRules =>
      'قاعده ذخیره شد. قواعد دیداری خاموش‌اند — در تنظیمات فعالشان کنید تا اعمال شود.';

  @override
  String get emberXrayLogsPageScrollLongLinesSideways =>
      'خطوط طولانی را افقی اسکرول کن';

  @override
  String get emberXrayLogsPageTheLogsCouldNot =>
      'گزارش‌ها خوانده نشدند. تازه‌سازی را امتحان کنید.';

  @override
  String get emberXrayLogsPageWrapLines => 'شکستن خطوط';

  @override
  String get emberDpiLabPageChooseAConfig => 'یک پیکربندی انتخاب کنید';

  @override
  String get emberDpiLabPageTheRunWasStopped =>
      'اجرا پیش از اولین آزمون متوقف شد.';

  @override
  String get emberDpiLabPageTheRunDidNot =>
      'اجرا شروع نشد — شاید آزمایشگاه خاموش است، یا اجرای دیگری از آزمایشگاه هنوز در حال پایان است.';

  @override
  String get emberDpiLabPageTheLabRunCould =>
      'اجرای آزمایشگاه نتوانست تمام شود.';

  @override
  String get emberDpiLabPageTheWinnerCouldNot => 'برنده ذخیره نشد.';

  @override
  String get emberDpiLabPageNothingWasRememberedThe =>
      'چیزی به یاد سپرده نشد — برد برای این شبکه ثبت نشد.';

  @override
  String get emberDpiLabPageThatPickCouldNot => 'آن انتخاب ذخیره نشد.';

  @override
  String get emberDpiLabPageNothingWasFiledThe =>
      'چیزی ثبت نشد — انتخاب برای این شبکه ثبت نشد.';

  @override
  String get emberDpiLabPageThatConfigIsNo =>
      'آن پیکربندی دیگر در فهرست شما نیست — پیکربندی دیگری برای اتصال انتخاب کنید.';

  @override
  String get emberDpiLabPageAConnectionIsAlready =>
      'یک اتصال هم‌اکنون در جریان است.';

  @override
  String get emberDpiLabPageASessionIsPaused =>
      'یک نشست متوقف است — ابتدا آن را ازسر بگیرید یا قطع کنید، سپس متصل شوید.';

  @override
  String get emberDpiLabPageAlreadyConnectedToThis =>
      'هم‌اکنون به این پیکربندی متصل‌اید — راهبرد به‌یادسپرده از اتصال بعدی اعمال می‌شود.';

  @override
  String get emberDpiLabPageAnotherEngineSessionIs =>
      'یک نشست موتور دیگر زنده است — ابتدا آن را قطع کنید، سپس متصل شوید.';

  @override
  String emberDpiLabPageConnectFailed(String value) {
    return 'اتصال ناموفق بود: $value';
  }

  @override
  String get emberDpiLabPageTheConnectionWasCancelled => 'اتصال لغو شد.';

  @override
  String get emberDpiLabPageJustNow => 'همین حالا';

  @override
  String emberDpiLabPageMinAgo(String value) {
    return '$value دقیقه پیش';
  }

  @override
  String emberDpiLabPageHAgo(String value) {
    return '$value ساعت پیش';
  }

  @override
  String emberDpiLabPageDAgo(String value) {
    return '$value روز پیش';
  }

  @override
  String get emberDpiLabPageStrategyLab => '‹ آزمایشگاه راهبرد';

  @override
  String get emberDpiLabPageTestResultsForThe =>
      'نتایج آزمون برای پیکربندی انتخاب‌شده';

  @override
  String emberDpiLabPageTarget(String label, String address, String latDigits) {
    return 'هدف · $label · $address:$latDigits';
  }

  @override
  String get emberDpiLabPageAboutTheLab => 'دربارهٔ آزمایشگاه';

  @override
  String get emberDpiLabPageClose => 'بستن';

  @override
  String emberDpiLabPageNetwork(String dpiLabNetworkLabel) {
    return 'شبکه: $dpiLabNetworkLabel';
  }

  @override
  String get emberDpiLabPageASessionIsLive =>
      'یک نشست زنده است — کشف از هسته‌های آزمایشی یکبارمصرف استفاده می‌کند و هرگز به آن دست نمی‌زند.';

  @override
  String get emberDpiLabPageABulkDelayTest =>
      'یک آزمون تأخیر گروهی در حال اجراست — آزمون‌های آزمایشگاه پشت آن صف می‌بندند و ممکن است بیشتر طول بکشند.';

  @override
  String get emberDpiLabPageConfigToTest => 'پیکربندی برای آزمون';

  @override
  String get emberDpiLabPageNoConfigTheLab =>
      'هیچ پیکربندی‌ای که آزمایشگاه بتواند بیازماید نیست. راهبردهایش لایهٔ TLS هستهٔ Xray را شکل می‌دهند: پیکربندی‌های WireGuard و Hysteria2 و QUIC لایهٔ اتصال خودشان را می‌سازند (QUIC از هسته حذف شده است)، و پیکربندی‌های موتور جانبی توسط موتورهای خودشان شماره‌گیری می‌شوند — هیچ‌کدام را نمی‌توان اینجا صادقانه شکل داد یا نمره داد.';

  @override
  String get emberDpiLabPageTestsRunOneAt =>
      'آزمون‌ها یکی‌یکی اجرا می‌شوند — توقف پس از پایان آزمون کنونی اثر می‌کند (تا ~15 ثانیه).';

  @override
  String get emberDpiLabPageThePreviousConfigIs =>
      'پیکربندی قبلی دیگر در دسترس نیست — دیگری انتخاب کنید.';

  @override
  String emberDpiLabPageConfigNotListedWireguard(
    String excluded,
    String value,
  ) {
    return '$excluded پیکربندی$value فهرست نشد: پیکربندی‌های WireGuard و Hysteria2 و QUIC و موتور جانبی، که آزمایشگاه نمی‌تواند شکل دهد.';
  }

  @override
  String get emberDpiLabPageRunDiscovery => 'اجرای کشف';

  @override
  String get emberDpiLabPageSelectAll => 'انتخاب همه';

  @override
  String get emberDpiLabPageSelectNone => 'انتخاب هیچ‌کدام';

  @override
  String get emberDpiLabPageTestOnlyThis => 'فقط همین را تست کنید';

  @override
  String get emberDpiLabPageSoloNoTrafficHeading =>
      'این استراتژی ترافیکی رد نکرد';

  @override
  String emberDpiLabPageSoloNoTrafficBody(String label) {
    return 'در این اجرا فقط $label تست شد — استراتژی‌های دیگر بررسی نشدند، پس این نتیجه چیزی دربارهٔ آن‌ها نمی‌گوید.';
  }

  @override
  String get emberDpiLabPageTickAtLeastOne =>
      'برای اجرا دست‌کم یک راهبرد در زیر را تیک بزنید.';

  @override
  String emberDpiLabPageTestsAllStrategiesBelow(String length) {
    return 'همهٔ $length راهبرد زیر را می‌آزماید.';
  }

  @override
  String emberDpiLabPageTestsOfStrategiesUnticked(
    String labTicked,
    String length,
  ) {
    return '$labTicked از $length راهبرد را می‌آزماید — تیک‌نخورده‌ها نتایج ذخیره‌شده‌شان را نگه می‌دارند.';
  }

  @override
  String get emberDpiLabPageStrategiesOnThisNetwork => 'راهبردها روی این شبکه';

  @override
  String get emberDpiLabPageTickTheStrategiesA =>
      'راهبردهایی را که یک اجرا می‌آزماید تیک بزنید. یک نتیجه برای این پیکربندی ذخیره می‌ماند تا راهبردش دوباره آزموده شود.';

  @override
  String get emberDpiLabPageTheZapretEngineRows =>
      'ردیف‌های «موتور Zapret» موتور واقعی desync زاپرت (ciadpi) را به‌عنوان یک پروکسی محلی اجرا می‌کنند. تکنیک‌های جعل بسته‌اش — جعل‌های بد-چکسام، هم‌پوشانی توالی، تزریق RST، تکه‌بندی IP و تقسیم QUIC — روی اندروید به روت نیاز دارند و گنجانده نشده‌اند.';

  @override
  String get emberDpiLabPageNoEvasionNeededHere => 'اینجا نیازی به گریز نیست';

  @override
  String emberDpiLabPageWhatWorksHere(String label) {
    return 'آنچه اینجا کار می‌کند: $label';
  }

  @override
  String emberDpiLabPageConfirmedWithAReal(
    String detail,
    String realMs,
    String value,
    String ms,
    String p0,
    String p1,
    String p2,
  ) {
    return '$detail با یک بررسی واقعی تأیید شد: YouTube از طریق تونل در $realMs میلی‌ثانیه بار شد$value. آزمون سریع در $ms میلی‌ثانیه پاسخ داد (کاوش‌ها $p0 / $p1 / $p2 میلی‌ثانیه) — آزمون سریع به‌تنهایی هرگز یک راهبرد را تأیید نمی‌کند.';
  }

  @override
  String emberDpiLabPageRememberedForConnectsOn(String filedLabel) {
    return 'برای $filedLabel به یاد سپرده شد — اتصال‌ها روی این شبکه اول آن را شماره‌گیری می‌کنند.';
  }

  @override
  String get emberDpiLabPageConnectNow => 'اکنون متصل شو';

  @override
  String get emberDpiLabPageRunStopped => 'اجرا متوقف شد';

  @override
  String get emberDpiLabPageNoStrategyCarriedTraffic =>
      'هیچ راهبردی ترافیک عبور نداد';

  @override
  String get emberDpiLabPageTheRunWasStopped2 =>
      'اجرا پیش از آزمودن همهٔ راهبردها متوقف شد، پس این حکم دربارهٔ آزموده‌نشده‌ها نیست. هیچ‌یک از آزموده‌شده‌ها پیش از توقف بررسی واقعی را نگذراندند.';

  @override
  String get emberDpiLabPageNothingTestedHerePassed =>
      'هیچ‌یک از آزموده‌شده‌ها اینجا بررسی واقعی روی این شبکه را نگذراند. راهبردی که پاسخ می‌دهد و سپس یخ می‌زند در بالا دقیقاً همان‌طور فهرست شده است — به‌عنوان برنده به یاد سپرده نمی‌شود. شاید سرور پایین است، یا این شبکه خود نشانی سرور را مسدود می‌کند که هیچ شکل دست‌دهی‌ای نمی‌تواند درست کند. راهبردی در بالا که پاسخ داده همچنان می‌تواند از ردیفش به‌عنوان انتخاب خودتان ثبت شود — به‌عنوان یک انتخاب ثبت می‌شود، نه یک برد.';

  @override
  String get emberDpiLabPageRememberedNetworks => 'شبکه‌های به‌یادسپرده';

  @override
  String get emberDpiLabPageForgetAll => 'فراموش کردن همه';

  @override
  String get emberDpiLabPageStrategyUpdates => 'به‌روزرسانی‌های راهبرد';

  @override
  String get emberDpiLabPageNoCommunityStrategiesInstalled =>
      'هنوز راهبرد اجتماعی‌ای نصب نشده است. راهبردهای تازه می‌توانند از فید اجتماعی بیایند — بدون نیاز به به‌روزرسانی برنامه — و به فهرست بالا بپیوندند.';

  @override
  String emberDpiLabPageCommunityStrategInstalledListed(
    String length,
    String value,
    String value2,
  ) {
    return '$length راهبرد اجتماعی$value نصب شد$value2. در بالا فهرست شده‌اند؛ فقط وقتی آزمایشگاه روشن است استفاده می‌شوند.';
  }

  @override
  String get emberDpiLabPageFindWorkingEndpointsOn =>
      'نقاط پایانی کارا روی این شبکه را با موتور SenPaiScanner بیابید (هستهٔ Xray خودش، کاوش‌های ضد-DPI، اسکن همسایه). نتایج برتر از طریق یک قالبی که انتخاب می‌کنید به‌عنوان پروفایل‌های معمولی وارد می‌شوند و پیش از نمایش به‌عنوان کارا با بررسی واقعی — YouTube از طریق تونل — دوباره بررسی می‌شوند.';

  @override
  String emberDpiLabPageWorksMs(String realMs) {
    return 'کار می‌کند · $realMs میلی‌ثانیه';
  }

  @override
  String get emberDpiLabPageFailedTheRealCheck =>
      'بررسی واقعی ناموفق بود — YouTube بار نشد';

  @override
  String get emberDpiLabPageAnsweredTheRealCheck =>
      'پاسخ داد — بررسی واقعی اجرا نشد';

  @override
  String get emberDpiLabPageAnswersThenTheSession =>
      'پاسخ می‌دهد، سپس نشست یخ می‌زند';

  @override
  String get emberDpiLabPageAnswersConfirmationCouldNot =>
      'پاسخ می‌دهد — تأیید اجرا نشد';

  @override
  String get emberDpiLabPageNotInThisRun => 'در این اجرا نیست';

  @override
  String emberDpiLabPageSaved(String ageLabel, String value) {
    return 'ذخیره شد $ageLabel$value';
  }

  @override
  String get emberDpiLabPageYourPick => 'انتخاب شما';

  @override
  String get emberDpiLabPageUseThis => 'استفاده از این';

  @override
  String get emberDpiLabPageSortedByPing =>
      'مرتب‌شده بر اساس پینگ — سریع‌ترین تأییدشده اول.';

  @override
  String get emberDpiLabPageDisabledWhileRunning =>
      'حین اجرای تست لب در دسترس نیست — اول تست را متوقف کن.';

  @override
  String emberDpiLabPageRealFailedStage(String stage) {
    return 'بررسی واقعی در مرحلهٔ $stage ناموفق بود — یوتیوب لود نشد';
  }

  @override
  String emberDpiLabPageQuickMs(String ms) {
    return 'تست سریع $ms میلی‌ثانیه';
  }

  @override
  String get emberDpiLabPageBlockedUseThis =>
      'این استراتژی اصلاً جواب نداده، چیزی برای استفاده نیست. دوباره تستش کن یا یکی را انتخاب کن که جواب داده.';

  @override
  String get emberDpiLabPageRealChecking =>
      'بررسی واقعی: در حال لود یوتیوب با این استراتژی…';

  @override
  String get emberDpiLabPageHeldForRealCheck =>
      'تست سریع را گذراند — منتظر بررسی واقعی';

  @override
  String get emberDpiLabPageRealCheckPhase =>
      'بررسی واقعی: هر استراتژی که قبول شده حالا یوتیوب را از هستهٔ تست خودش لود می‌کند. VPN دقیقاً همان‌طور که هست می‌ماند — هیچ‌چیز خودش وصل نمی‌شود.';

  @override
  String get emberSenpaiPageTheScannerIsNot => 'اسکنر در دسترس نیست.';

  @override
  String get emberSenpaiPageScanFirstThereIs =>
      'ابتدا اسکن کنید — چیزی برای آزمون سرعت نیست.';

  @override
  String get emberSenpaiPageTheScannerDidNot =>
      'اسکنر شروع نشد — وضعیتش را در زیر ببینید.';

  @override
  String emberSenpaiPageSenpai(String endpoint) {
    return 'سنپای $endpoint';
  }

  @override
  String get emberSenpaiPageNothingWasImportedThe =>
      'چیزی وارد نشد — پیوندهای تولیدشده تجزیه نشدند.';

  @override
  String emberSenpaiPageImportedProfileNowRunning(String added, String value) {
    return '$added پروفایل$value وارد شد — اکنون بررسی واقعی روی آن‌ها در حال اجراست…';
  }

  @override
  String emberSenpaiPageImportedProfileEmberReal(
    String length,
    String value,
    String working,
    String value2,
    String value3,
  ) {
    return '$length پروفایل$value وارد شد: Ember با بررسی واقعی: $working کارا$value2$value3. با اتصال‌های آزمایشی واقعی از طریق تونل بررسی شد.';
  }

  @override
  String get emberSenpaiPageOffByDefaultWhen =>
      'به‌صورت پیش‌فرض خاموش. وقتی روشن است، موتور SenPaiScanner این شبکه را برای نقاط پایانی پاسخ‌دهنده اسکن می‌کند (منابع IP عمومی، اسکن همسایه، کاوش‌های ضد-DPI با هستهٔ Xray خودش). یک اسکن طولانی با برنامه زندگی می‌کند: اگر برنامه وسط اسکن کشته شود، وضعیت ذخیره‌شدهٔ اسکن آن را اینجا قابل ادامه می‌کند — هرگز بی‌صدا نمی‌میرد.';

  @override
  String get emberSenpaiPageScan => 'اسکن';

  @override
  String get emberSenpaiPageCandidatesToTry => 'کاندیداها برای تلاش';

  @override
  String get emberSenpaiPageTimeoutSeconds => 'مهلت (ثانیه)';

  @override
  String get emberSenpaiPagePortsCommaSeparated => 'پورت‌ها (با کاما جدا)';

  @override
  String get emberSenpaiPageTargetsOptionalOnePer =>
      'هدف‌ها (اختیاری، در هر خط یکی)';

  @override
  String get emberSenpaiPageTopResultsToKeep => 'نتایج برتر برای نگه داشتن';

  @override
  String get emberSenpaiPageSpeedTestSizeKib => 'اندازهٔ آزمون سرعت (KiB)';

  @override
  String get emberSenpaiPageMinimumSpeedMbitS => 'کمینهٔ سرعت (Mbit/s)';

  @override
  String get emberSenpaiPageGentleMode => 'حالت ملایم';

  @override
  String get emberSenpaiPageRequireWebsocket => 'الزام WebSocket';

  @override
  String get emberSenpaiPageNeighbourScan => 'اسکن همسایه';

  @override
  String get emberSenpaiPageDirectOnlyTargetsRequired =>
      'فقط مستقیم (هدف‌ها الزامی)';

  @override
  String get emberSenpaiPageAntiDpiProbesFinalmask =>
      'کاوش‌های ضد-DPI (شکل‌دهی finalmask + uTLS)';

  @override
  String get emberSenpaiPageSpeedTestResults => 'نتایج آزمون سرعت';

  @override
  String get emberSenpaiPageStopSavesState => 'توقف (وضعیت را ذخیره می‌کند)';

  @override
  String get emberSenpaiPageMeasuringDirectSpeed =>
      'در حال اندازه‌گیری سرعت مستقیم';

  @override
  String get emberSenpaiPageCheckingAddresses => 'در حال بررسی نشانی‌ها';

  @override
  String emberSenpaiPageStageTestedHealthyResults(
    String stage,
    String value,
    String tested,
    String total,
    String healthy,
    String rowsTotal,
    String value2,
    String value3,
  ) {
    return 'مرحله: $stage$value · آزموده شد $tested/$total · سالم $healthy · نتایج $rowsTotal$value2$value3';
  }

  @override
  String get emberSenpaiPageTheScannerBinaryIs =>
      'باینری اسکنر در این ساخت در دسترس نیست.';

  @override
  String get emberSenpaiPageResults => 'نتایج';

  @override
  String get emberSenpaiPageMeasuredByTheScanneru2019s =>
      'با Xray خود اسکنر اندازه‌گیری شده — کاندیداها، نه حکم‌ها. واردات آن‌ها را با بررسی واقعی Ember دوباره بررسی می‌کند.';

  @override
  String get emberSenpaiPageImportAsProfilesOf =>
      'وارد کردن به‌عنوان پروفایل‌های';

  @override
  String get emberSenpaiPageNoTlsVlessVmess =>
      'هنوز پروفایل TLS از نوع VLESS/VMess/Trojan برای استفاده به‌عنوان قالب نیست — ابتدا یکی وارد یا بسازید.';

  @override
  String get emberSenpaiPageImportTopResults => 'وارد کردن نتایج برتر';

  @override
  String get emberSenpaiPageRealCheckPending => 'بررسی واقعی: در انتظار';

  @override
  String get emberSenpaiPageRealCheckCouldNot => 'بررسی واقعی: اجرا نشد';

  @override
  String emberSenpaiPageRealCheckMs(String value) {
    return 'بررسی واقعی: $value میلی‌ثانیه';
  }

  @override
  String get emberSenpaiPageRealCheckFailed => 'بررسی واقعی: ناموفق';

  @override
  String get emberCfScannerPageTheHostDidNot =>
      'هاست روی DoH resolve نشد؛ لبه‌های گزیده را با نام آن به‌عنوان SNI می‌کاود.';

  @override
  String emberCfScannerPageProbingItsResolvedAddresses(String latDigits) {
    return '$latDigits نشانی resolveشده‌اش به‌همراه لبه‌های گزیده را می‌کاود.';
  }

  @override
  String get emberCfScannerPageTheScanFailedCheck =>
      'اسکن ناموفق بود — اتصال را بررسی کنید و دوباره تلاش کنید.';

  @override
  String emberCfScannerPageNoEdgeAnsweredFor(String host) {
    return 'هیچ لبه‌ای برای $host روی این شبکه پاسخ نداد.';
  }

  @override
  String emberCfScannerPageUse(String ip) {
    return 'استفاده از $ip…';
  }

  @override
  String get emberCfScannerPageAsTheWarpEndpoint =>
      'به‌عنوان نقطهٔ پایانی WARP';

  @override
  String get emberCfScannerPageAsTheMasqueEndpoint =>
      'به‌عنوان نقطهٔ پایانی MASQUE';

  @override
  String emberCfScannerPagePinsThisEngineS(String ip) {
    return 'نقطهٔ پایانی این موتور را به $ip:2408 سنجاق می‌کند';
  }

  @override
  String get emberCfScannerPageAsTheEmberwarpGateway =>
      'به‌عنوان درگاه EmberWarp';

  @override
  String emberCfScannerPagePinsTheEmberwarpGateway(String ip) {
    return 'درگاه EmberWarp را به $ip:2408 سنجاق می‌کند';
  }

  @override
  String get emberCfScannerPageAsAPsiphonCdn => 'به‌عنوان یک لبهٔ CDN سایفون';

  @override
  String emberCfScannerPageSniOnThePsiphon(String host) {
    return 'SNI $host، روی فهرست لبهٔ Psiphon';
  }

  @override
  String get emberCfScannerPageCreateANewConfig =>
      'ساختن یک پیکربندی تازه با این نشانی';

  @override
  String emberCfScannerPageOpensTheEditorWith(String ip) {
    return 'ویرایشگر را با $ip پرشده باز می‌کند';
  }

  @override
  String get emberCfScannerPageAsTheAddressOf =>
      'به‌عنوان نشانی یک پیکربندی (SNI و Host همان‌طور می‌مانند):';

  @override
  String emberCfScannerPageEndpointPinnedTo2408(String value, String ip) {
    return '$value نقطهٔ پایانی به $ip:2408 سنجاق شد. در گزینه‌های موتور پاکش کنید تا به اسکن برگردید.';
  }

  @override
  String emberCfScannerPageCf(String ip) {
    return 'CF $ip';
  }

  @override
  String emberCfScannerPageEmberwarpGatewayPinnedTo(String ip) {
    return 'درگاه EmberWarp به $ip:2408 سنجاق شد. در تنظیمات EmberWarp پاکش کنید تا به اسکن هسته برگردید.';
  }

  @override
  String emberCfScannerPageAddedToThePsiphon(String ip) {
    return '$ip به لبه‌های CDN سایفون اضافه شد.';
  }

  @override
  String emberCfScannerPageNowUsesItsSni(String name, String ip) {
    return '$name اکنون از $ip استفاده می‌کند — SNI و Host آن بدون تغییر.';
  }

  @override
  String get emberCfScannerPageCloudflareCleanIp => 'IP پاک Cloudflare';

  @override
  String get emberCfScannerPageFindsCloudflareEdgeIps =>
      'IPهای لبهٔ Cloudflare را که از این شبکه پاسخ می‌دهند می‌یابد، برای پیکربندی‌های جبهه‌دار Cloudflare خودتان. یک لبه وقتی پاسخ می‌دهد که برای هاست یک دست‌دهی TLS بگیرد و به یک درخواست HEAD پاسخ دهد.';

  @override
  String get emberCfScannerPageSniHost => 'SNI / HOST';

  @override
  String get emberCfScannerPageHostSni => 'هاست (SNI)';

  @override
  String get emberCfScannerPageResults => 'نتایج';

  @override
  String get emberCfScannerPageNoAnsweringEdgesOn =>
      'لبهٔ پاسخ‌دهنده‌ای روی این شبکه نیست.';

  @override
  String get emberCfScannerPageNoEdgeIpsTested =>
      'هنوز IP لبه‌ای آزموده نشده است';

  @override
  String get emberCfScannerPageTapOneToUse =>
      'روی یکی بزنید تا به‌عنوان نشانی یک پروفایل استفاده شود. فقط نشانی تغییر می‌کند — SNI و Host همان‌طور می‌مانند.';

  @override
  String get emberChainBuilderPageEmberwarpWarp => 'EmberWarp (WARP)';

  @override
  String get emberChainBuilderPageDnsttDnsTunnel => 'DNSTT (تونل DNS)';

  @override
  String get emberChainBuilderPageOlcrtcVideoCallTunnel =>
      'OLCRTC (تونل تماس تصویری)';

  @override
  String get emberChainBuilderPageGiveTheChainA => 'به زنجیره یک نام بدهید.';

  @override
  String get emberChainBuilderPageTheFirstHopMust =>
      'اولین پرش باید یک موتور باشد (EmberWarp و Psiphon و DNSTT یا OLCRTC) — یک پیکربندی نمی‌تواند پیکربندی دیگری را در این سازوکار حمل کند.';

  @override
  String get emberChainBuilderPagePickTheExitConfig =>
      'پیکربندی خروجی را انتخاب کنید.';

  @override
  String get emberChainBuilderPageThatConfigIsServed =>
      'آن پیکربندی توسط هستهٔ جانبی سرو می‌شود — لایهٔ زیرین زنجیره نمی‌تواند آن را حمل کند. پیکربندی‌ای انتخاب کنید که هستهٔ Xray مستقیم سرو می‌دهد.';

  @override
  String get emberChainBuilderPageThatConfigDependsOn =>
      'آن پیکربندی به UDP وابسته است (WireGuard / QUIC / KCP) — پرش Psiphon نمی‌تواند UDP را حمل کند، پس زنجیره متصل می‌شود و سپس بی‌صدا ترافیکش را می‌اندازد.';

  @override
  String get emberChainBuilderPageThatWireguardConfigAlready =>
      'آن پیکربندی WireGuard هم‌اکنون روی یک وب‌سوکت (wstunnel) تونل می‌شود — انباشتن لایهٔ زیرین زیر آن پشتیبانی نمی‌شود.';

  @override
  String get emberChainBuilderPageChainSaved => 'زنجیره ذخیره شد';

  @override
  String get emberChainBuilderPageTheExitConfigNo =>
      'پیکربندی خروجی دیگر وجود ندارد — این زنجیره را حذف کنید.';

  @override
  String get emberChainBuilderPageChainAppliedForThe =>
      'زنجیره برای نشست بعدی اعمال شد — نشست در حال اجرا زنجیره‌ای نیست. برای استفاده دوباره متصل شوید.';

  @override
  String emberChainBuilderPageChainAppliedUnderConnect(
    String value,
    String name,
  ) {
    return 'زنجیره اعمال شد: $value زیر $name — از خانه متصل شوید.';
  }

  @override
  String get emberChainBuilderPageAChainSendsYour =>
      'یک زنجیره ترافیک شما را ابتدا از طریق یک موتور لایهٔ زیرین می‌فرستد، سپس از پیکربندی خروجی خارج می‌کند. اولین پرش باید یک موتور باشد — هسته‌ها نمی‌توانند یک پیکربندی را زیر دیگری انباشته کنند.';

  @override
  String get emberChainBuilderPageNewChain => 'زنجیرهٔ تازه';

  @override
  String get emberChainBuilderPageChainName => 'نام زنجیره';

  @override
  String get emberChainBuilderPageFirstHopUnderlayEngine =>
      'اولین پرش (موتور لایهٔ زیرین)';

  @override
  String get emberChainBuilderPageExitConfig => 'پیکربندی خروجی';

  @override
  String get emberChainBuilderPagePickAConfig => 'یک پیکربندی انتخاب کنید';

  @override
  String get emberChainBuilderPageSaveChain => 'ذخیرهٔ زنجیره';

  @override
  String get emberChainBuilderPageNoSavedChainsYet =>
      'هنوز زنجیرهٔ ذخیره‌شده‌ای نیست.';

  @override
  String get emberChainBuilderPageDeleteChain => 'حذف زنجیره';

  @override
  String get emberRuleBuilderPageRuleBuilder => 'سازندهٔ قواعد';

  @override
  String get emberRuleBuilderPageRuleName => 'نام قاعده';

  @override
  String get emberRuleBuilderPageSendMatchesTo => 'فرستادن تطابق‌ها به';

  @override
  String get emberRuleBuilderPageThisRuleTargetsBypass =>
      'این قاعده Bypass WARP را هدف می‌گیرد، اما روکش WARP خاموش است، پس قاعده غیرفعال است و به هسته فرستاده نمی‌شود.';

  @override
  String get emberRuleBuilderPageBlockHttpsSvcbLookups =>
      'مسدود کردن جستجوهای HTTPS/SVCB';

  @override
  String get emberRuleBuilderPageNotSupportedByThe =>
      'هنوز توسط هستهٔ Xray پشتیبانی نمی‌شود — پرس‌وجوهای HTTPS/SVCB را نمی‌توان به‌ازای هر قاعده پالایش کرد.';

  @override
  String get emberRuleBuilderPageCompiledRules => 'قواعد کامپایل‌شده';

  @override
  String get emberRuleBuilderPageNoConditionsYetThis =>
      'هنوز شرطی نیست — این قاعده با هیچ چیز تطابق نمی‌کند.';

  @override
  String get emberRuleBuilderPageAllAnd => 'همه (AND)';

  @override
  String get emberRuleBuilderPageAnyOr => 'هر کدام (OR)';

  @override
  String get emberRuleBuilderPageNot => 'NOT';

  @override
  String get emberRuleBuilderPageAddCondition => 'افزودن شرط';

  @override
  String get emberRuleBuilderPageAddGroup => 'افزودن گروه';

  @override
  String get emberRuleBuilderPageRemoveCondition => 'حذف شرط';

  @override
  String get emberDnsPresetsPageDnsPresets => 'پیش‌تنظیم‌های DNS';

  @override
  String get emberDnsPresetsPageTapAPresetTo =>
      'روی یک پیش‌تنظیم بزنید تا فیلد DNS راه‌دور پر شود. ارائه‌دهنده‌هایی با یک نشانی DoH منتشرشده آن URL را پر می‌کنند؛ بقیه هر دو نشانی را پر می‌کنند. تا وقتی نزنید چیزی تغییر نمی‌کند و خود فیلد برای مقدار خودتان قابل ویرایش می‌ماند.';

  @override
  String get emberDnsPresetsPageTapAPresetTo2 =>
      'روی یک پیش‌تنظیم بزنید تا فیلد DNS محلی با اولین نشانی‌اش پر شود. تا وقتی نزنید چیزی تغییر نمی‌کند و خود فیلد برای مقدار خودتان قابل ویرایش می‌ماند.';

  @override
  String get emberDnsPresetsPageProbedThroughTheCurrent =>
      'از طریق اتصال کنونی کاویده شد.';

  @override
  String get emberDnsPresetsPageProbedDirectlyNoConnection =>
      'مستقیم کاویده شد — اتصالی برقرار نیست.';

  @override
  String get emberDnsPresetsPageAntiSanctionsResolversRun =>
      'ریزولورهای ضدتحریم از داخل ایران اجرا می‌شوند. روی شبکه‌های ایرانی پاسخ می‌دهند؛ نشانی‌های خصوصی 10.202 هرگز از خارج پاسخ نمی‌دهند.';

  @override
  String get emberDnsttSettingsPageFillInTheResolver =>
      'ابتدا ریزولور، دامنهٔ تونل و یک کلید عمومی معتبر سرور (64 رقم هگز) را پر کنید.';

  @override
  String get emberDnsttSettingsPageTheDnsttClientIs =>
      'مشتری DNSTT در این ساخت در دسترس نیست.';

  @override
  String emberDnsttSettingsPageClientRunningListeningOn(String latDigits) {
    return 'مشتری در حال اجراست — روی 127.0.0.1:$latDigits گوش می‌دهد.';
  }

  @override
  String get emberDnsttSettingsPageClientIsStarting => 'مشتری در حال شروع است…';

  @override
  String get emberDnsttSettingsPageClientStoppedUnexpectedly =>
      'مشتری به‌صورت غیرمنتظره ایستاد.';

  @override
  String get emberDnsttSettingsPageClientIsNotRunning =>
      'مشتری در حال اجرا نیست. با نشست بعدی V2Ray وقتی DNSTT لایهٔ زیرین است شروع می‌شود.';

  @override
  String get emberDnsttSettingsPageHowDnsttWorks => 'DNSTT چگونه کار می‌کند';

  @override
  String emberDnsttSettingsPageDnsttTunnelsThroughDns(String latDigits) {
    return 'DNSTT از طریق پرس‌وجوهای DNS به سرور خودتان تونل می‌کند. یک dnstt-server باید آنجا با همان دامنهٔ تونل و کلید اجرا شود و به یک پروکسی SOCKS روی آن سرور فوروارد کند — مشتری به‌تنهایی کاری نمی‌کند. Ember مشتری را روی 127.0.0.1:$latDigits اجرا می‌کند و نشست V2Ray را از طریق آن شماره‌گیری می‌کند.';
  }

  @override
  String get emberDnsttSettingsPageResolverTransport => 'انتقال ریزولور';

  @override
  String get emberDnsttSettingsPageDnsOverHttps => 'DNS روی HTTPS';

  @override
  String get emberDnsttSettingsPageDnsOverTls => 'DNS روی TLS';

  @override
  String get emberDnsttSettingsPagePlainUdpDns => 'DNS سادهٔ UDP';

  @override
  String get emberDnsttSettingsPageTunnelDomain => 'دامنهٔ تونل';

  @override
  String get emberDnsttSettingsPageServerPublicKey => 'کلید عمومی سرور';

  @override
  String get emberDnsttSettingsPage64HexDigitsFrom =>
      '64 رقم هگز، از dnstt-server -gen-key';

  @override
  String get emberDnsttSettingsPageThePublicKeyIs =>
      'کلید عمومی الزامی است — مشتری بدون آن شروع نمی‌کند.';

  @override
  String get emberDnsttSettingsPagePublicKeyLooksValid =>
      'کلید عمومی معتبر به نظر می‌رسد.';

  @override
  String get emberDnsttSettingsPageNotAValidKey =>
      'هنوز کلید معتبری نیست: باید دقیقاً 64 رقم هگز باشد.';

  @override
  String get emberDnsttSettingsPageClientLogCopied => 'گزارش مشتری کپی شد';

  @override
  String get emberDnsttSettingsPageCopy => 'کپی';

  @override
  String get emberDnsttSettingsPageReadyTheNextV2ray =>
      'آماده: نشست بعدی V2Ray با لایهٔ زیرین DNSTT این مشتری را شروع می‌کند.';

  @override
  String get emberDnsttSettingsPageFillInAllThree =>
      'هر سه فیلد سرور را پر کنید تا از لایهٔ زیرین DNSTT استفاده کنید.';

  @override
  String get emberSniSpoofPageForADomainIn =>
      'برای دامنه‌ای در این فهرست، موتور sing-box پیش از دست‌دهی واقعی یک سلام TLS جعلی با نام فریب می‌فرستد تا پالایشگری که نام را می‌خواند فریب را ببیند. قاعده دامنه و زیردامنه‌هایش را پوشش می‌دهد. برای پیکربندی‌هایی اعمال می‌شود که موتور sing-box سرو می‌دهد (TUIC و AnyTLS و Snell و Naive و پیکربندی‌های منحرف‌شده).';

  @override
  String get emberSniSpoofPageNoRulesYetAdd =>
      'هنوز قاعده‌ای نیست. یکی اضافه کنید — دامنه‌ای که یک پالایشگر با نام مسدود می‌کند و یک نام بی‌ضرر که به‌جایش نشان داده شود.';

  @override
  String get emberSniSpoofPageCoreDefaultMethod => 'روش پیش‌فرض هسته';

  @override
  String emberSniSpoofPageMethod(String value) {
    return 'روش: $value';
  }

  @override
  String get emberSniSpoofPageDomainEGExample => 'دامنه (مثل example.com)';

  @override
  String get emberSniSpoofPageDecoyNameEG => 'نام فریب (مثل cdn.example.net)';

  @override
  String get emberSniSpoofPageCoreDefault => 'پیش‌فرض هسته';

  @override
  String get emberOlcrtcSettingsPageThatIsNotA =>
      'این یک پیوند کامل olcrtc:// نیست — به یک ارائه‌دهنده، یک انتقال، یک اتاق و کلید 64-هگز نیاز دارد.';

  @override
  String get emberOlcrtcSettingsPageLinkAppliedReviewAnd =>
      'پیوند اعمال شد — بازبینی و ذخیره کنید.';

  @override
  String get emberOlcrtcSettingsPageFillInTheRoom =>
      'ابتدا اتاق و یک کلید معتبر را پر کنید.';

  @override
  String get emberOlcrtcSettingsPageOlcrtcLinkCopied =>
      'پیوند olcrtc:// کپی شد';

  @override
  String get emberOlcrtcSettingsPageFillInTheRoom2 =>
      'ابتدا اتاق و یک کلید مشترک معتبر (64 رقم هگز) را پر کنید.';

  @override
  String get emberOlcrtcSettingsPageFullRoomUrlE =>
      'URL کامل اتاق، مثل https://meet.jit.si/myroom';

  @override
  String get emberOlcrtcSettingsPageRoomIdOrLink =>
      'شناسهٔ اتاق یا پیوند از Telemost';

  @override
  String get emberOlcrtcSettingsPageRoomIdFromWbstream =>
      'شناسهٔ اتاق از WBStream';

  @override
  String get emberOlcrtcSettingsPageTheOlcrtcClientIs =>
      'مشتری OLCRTC در این ساخت در دسترس نیست.';

  @override
  String emberOlcrtcSettingsPageClientRunningTheCall(String latDigits) {
    return 'مشتری در حال اجراست — پیوند تماس برقرار است، روی 127.0.0.1:$latDigits گوش می‌دهد.';
  }

  @override
  String get emberOlcrtcSettingsPageClientIsStartingJoining =>
      'مشتری در حال شروع است (در حال پیوستن به تماس)…';

  @override
  String get emberOlcrtcSettingsPageClientIsNotRunning =>
      'مشتری در حال اجرا نیست. با نشست بعدی V2Ray وقتی OLCRTC لایهٔ زیرین است شروع می‌شود.';

  @override
  String get emberOlcrtcSettingsPageHowOlcrtcWorks => 'OLCRTC چگونه کار می‌کند';

  @override
  String emberOlcrtcSettingsPageOlcrtcHidesTheTunnel(String latDigits) {
    return 'OLCRTC تونل را داخل یک تماس تصویری پنهان می‌کند. این گوشی و سرور شما هر دو با همان کلید مشترک به همان اتاق تماس می‌پیوندند و ترافیک روی کانال‌های داده/تصویری تماس سوار می‌شود، رمزگذاری‌شده از سر تا سر. یک سرور olcrtc (همان برنامه در حالت srv) باید روی هاست شما اجرا شود — مشتری به‌تنهایی کاری نمی‌کند. Ember مشتری را روی 127.0.0.1:$latDigits اجرا می‌کند و نشست V2Ray را از طریق آن شماره‌گیری می‌کند. Jitsi + کانال داده ترکیب توصیه‌شدهٔ بالادستی است.';
  }

  @override
  String get emberOlcrtcSettingsPageShareLink => 'پیوند اشتراک';

  @override
  String get emberOlcrtcSettingsPageOlcrtcLink => 'پیوند olcrtc://';

  @override
  String get emberOlcrtcSettingsPagePasteALinkTo =>
      'یک پیوند بچسبانید تا فرم زیر پر شود';

  @override
  String get emberOlcrtcSettingsPageApplyLink => 'اعمال پیوند';

  @override
  String get emberOlcrtcSettingsPageCopyMyLink => 'کپی پیوند من';

  @override
  String get emberOlcrtcSettingsPageCopyBuildsTheLink =>
      'کپی پیوند را از مقادیر این فرم می‌سازد.';

  @override
  String get emberOlcrtcSettingsPageYandexTelemost => 'Yandex Telemost';

  @override
  String get emberOlcrtcSettingsPageDataChannel => 'کانال داده';

  @override
  String get emberOlcrtcSettingsPageVp8VideoChannel => 'کانال تصویری VP8';

  @override
  String get emberOlcrtcSettingsPageSeiVideoChannel => 'کانال تصویری SEI';

  @override
  String get emberOlcrtcSettingsPageVideoChannelQrTile =>
      'کانال تصویری (QR/کاشی)';

  @override
  String get emberOlcrtcSettingsPageSharedKey => 'کلید مشترک';

  @override
  String get emberOlcrtcSettingsPage64HexDigitsSame => '64 رقم هگز، همان سرور';

  @override
  String get emberOlcrtcSettingsPageTheSharedKeyIs =>
      'کلید مشترک الزامی است — مشتری بدون آن شروع نمی‌کند. یکی بسازید با: openssl rand -hex 32';

  @override
  String get emberOlcrtcSettingsPageSharedKeyLooksValid =>
      'کلید مشترک معتبر به نظر می‌رسد.';

  @override
  String get emberOlcrtcSettingsPageProviderTokenOptional =>
      'توکن ارائه‌دهنده (اختیاری)';

  @override
  String get emberOlcrtcSettingsPageOnlyForAccountsThat =>
      'فقط برای حساب‌هایی که یکی صادر می‌کنند (WBStream)';

  @override
  String get emberOlcrtcSettingsPageResolverForTheCall =>
      'ریزولور برای سرویس تماس';

  @override
  String get emberOlcrtcSettingsPageVp8Channel => 'کانال VP8';

  @override
  String get emberOlcrtcSettingsPageFpsBlankDefault => 'FPS (خالی = پیش‌فرض)';

  @override
  String get emberOlcrtcSettingsPageFramesPerTickBlank =>
      'فریم در هر تیک (خالی = پیش‌فرض)';

  @override
  String get emberOlcrtcSettingsPageSeiChannel => 'کانال SEI';

  @override
  String get emberOlcrtcSettingsPageFragmentSizeBytesBlank =>
      'اندازهٔ تکه، بایت (خالی = پیش‌فرض)';

  @override
  String get emberOlcrtcSettingsPageAckTimeoutMsBlank =>
      'مهلت ACK، میلی‌ثانیه (خالی = پیش‌فرض)';

  @override
  String get emberOlcrtcSettingsPageVideoChannel => 'کانال تصویری';

  @override
  String get emberOlcrtcSettingsPageWidthPxBlankDefault =>
      'عرض، پیکسل (خالی = پیش‌فرض)';

  @override
  String get emberOlcrtcSettingsPageHeightPxBlankDefault =>
      'ارتفاع، پیکسل (خالی = پیش‌فرض)';

  @override
  String get emberOlcrtcSettingsPageCodecQrcodeOrTile =>
      'کدک: qrcode یا tile (خالی = پیش‌فرض)';

  @override
  String get emberOlcrtcSettingsPageQrFragmentSizeBlank =>
      'اندازهٔ تکهٔ QR (خالی = پیش‌فرض)';

  @override
  String get emberOlcrtcSettingsPageQrRecoveryLowMedium =>
      'بازیابی QR: low/medium/high/highest';

  @override
  String get emberOlcrtcSettingsPageTileSizePxTile =>
      'اندازهٔ کاشی، پیکسل (فقط کاشی)';

  @override
  String get emberOlcrtcSettingsPageTileParityTileOnly =>
      'برابری کاشی % (فقط کاشی)';

  @override
  String get emberOlcrtcSettingsPageReadyTheNextV2ray =>
      'آماده: نشست بعدی V2Ray با لایهٔ زیرین OLCRTC این مشتری را شروع می‌کند.';

  @override
  String get emberOlcrtcSettingsPageFillInTheRoom3 =>
      'اتاق و کلید مشترک را پر کنید تا از لایهٔ زیرین OLCRTC استفاده کنید.';

  @override
  String get emberIranPages2147ConfigsCutByThe =>
      'پیکربندی‌های بریده‌شده توسط قاعدهٔ قرنطینه یا جاروب پینگ اینجا زندگی می‌کنند — غیرفعال، هرگز حذف‌نشده. بازیابی یکی شمارش خطایش را پاک می‌کند؛ می‌تواند بی‌درنگ دوباره متصل شود.';

  @override
  String get emberIranPages2147NothingIsQuarantined => 'چیزی قرنطینه نیست.';

  @override
  String get emberIranPages2147Restore => 'بازیابی';

  @override
  String get emberIranPages2147TlsHandshakeCompleted => 'دست‌دهی TLS کامل شد';

  @override
  String emberIranPages2147NoAnswer(String value) {
    return 'پاسخی نیست ($value)';
  }

  @override
  String get emberIranPages2147HandshakeFailed => 'دست‌دهی ناموفق بود';

  @override
  String emberIranPages2147ProbingCandidateFronts(String length) {
    return 'در حال کاوش $length جبههٔ کاندیدا…';
  }

  @override
  String emberIranPages2147OfFrontsAnsweredA(String pass, String length) {
    return '$pass از $length جبهه به یک دست‌دهی TLS روی این شبکه پاسخ دادند. روی یک قبول‌شده بزنید تا کپی شود — آن را به‌عنوان SNI یک پیکربندی در ویرایشگرش بچسبانید.';
  }

  @override
  String get emberIranPages2147OnWhitelistStyleFiltering =>
      'در پالایش سبک فهرست‌سفید، فقط نام‌های تأییدشده عبور می‌کنند. این اسکن با هر جبههٔ کاندیدا از این شبکه یک دست‌دهی واقعی TLS را امتحان می‌کند و پاسخ‌دهنده‌ها را رتبه‌بندی می‌کند.';

  @override
  String get emberIranPages2147RunScan => 'اجرای اسکن';

  @override
  String emberIranPages2147CopiedPasteItAs(String host) {
    return '$host کپی شد — آن را به‌عنوان SNI در ویرایشگر یک پیکربندی بچسبانید.';
  }

  @override
  String get emberIranPages2147Blocked => 'مسدود';

  @override
  String get emberIranPages2147RealRequest => 'درخواست واقعی';

  @override
  String get emberIranPages2147DnsResolvesTheServer =>
      'DNS نام سرور را resolve می‌کند';

  @override
  String emberIranPages2147DidNotResolve(String address) {
    return '$address resolve نشد.';
  }

  @override
  String emberIranPages2147ResolvedTo(String address, String address2) {
    return '$address به $address2 resolve شد.';
  }

  @override
  String get emberIranPages2147WalksTheRunningTunnel =>
      'تونل در حال اجرا را پله‌به‌پله می‌پیماید و راه‌حل اولین پلهٔ ناموفق را نام می‌برد.';

  @override
  String get emberIranPages2147WalksTheSelectedConfig =>
      'پیکربندی انتخاب‌شده را پله‌به‌پله می‌پیماید — DNS و TCP و TLS و اولین درخواست — و راه‌حل اولین پلهٔ ناموفق را نام می‌برد.';

  @override
  String get emberIranPages2147RunDiagnosis => 'اجرای تشخیص';

  @override
  String emberIranPages2147Remedy(String remedy) {
    return 'راه‌حل: $remedy';
  }

  @override
  String emberAutomationPagesEngine(String m) {
    return 'موتور $m';
  }

  @override
  String get emberAutomationPagesAtLeastOneEngine =>
      'دست‌کم یک موتور باید در زنجیره بماند.';

  @override
  String get emberAutomationPagesCrossEngineFallback => 'جایگزین بین‌موتوری';

  @override
  String get emberAutomationPagesWhenTheSelectedEngine =>
      'وقتی موتور انتخاب‌شده نمی‌تواند متصل شود، موتور بعدی در این ترتیب را به‌صورت خودکار امتحان کن';

  @override
  String get emberAutomationPagesTheChainOnlyAdvances =>
      'زنجیره فقط وقتی پیش می‌رود که یک اتصال ناموفق شود. تونلی که متصل می‌شود و بعداً می‌افتد توسط اتصال خودکار مجدد و کلید قطع اضطراری مدیریت می‌شود، نه زنجیره. هر موتور تلاش محدود خودش را می‌گیرد؛ اجرا در اولین موتوری که متصل شود می‌ایستد.';

  @override
  String get emberAutomationPagesMoveUp => 'بالا بردن';

  @override
  String get emberAutomationPagesMoveDown => 'پایین بردن';

  @override
  String get emberAutomationPagesEnginesInTheChain => 'موتورهای در زنجیره';

  @override
  String get emberAutomationPagesConnectByItselfWhen =>
      'وقتی یک محرک در زیر فعال شد خودش متصل شو';

  @override
  String get emberAutomationPagesAfterAReboot => 'پس از بازراه‌اندازی';

  @override
  String get emberAutomationPagesConnectsWhenTheApp =>
      'وقتی برنامه دفعهٔ بعد پس از بازشروع گوشی اجرا شود متصل می‌شود (اندروید نمی‌تواند پیش از آن یک VPN شروع کند)';

  @override
  String get emberAutomationPagesOnUntrustedWiFi => 'روی وای‌فای نامطمئن';

  @override
  String get emberAutomationPagesAWiFiNetwork =>
      'یک شبکهٔ وای‌فای که در فهرست مطمئن زیر نیست نامطمئن شمرده می‌شود؛ شبکه‌ای که اندروید نامش را آشکار نمی‌کند نیز نامطمئن شمرده می‌شود';

  @override
  String get emberAutomationPagesOnNetworkChange => 'هنگام تغییر شبکه';

  @override
  String get emberAutomationPagesWhenThePhoneMoves =>
      'وقتی گوشی به شبکهٔ دیگری می‌رود و چیزی متصل نیست. روی وای‌فای مطمئن سرکوب می‌شود؛ تغییرات دادهٔ موبایل نیز شمرده می‌شوند.';

  @override
  String get emberAutomationPagesTrustedWiFiNetworks =>
      'شبکه‌های وای‌فای مطمئن';

  @override
  String get emberAutomationPagesWiFiNameSsid => 'نام وای‌فای (SSID)';

  @override
  String get emberAutomationPagesTheChecksCouldNot =>
      'بررسی‌ها روی این شبکه اجرا نشدند.';

  @override
  String get emberAutomationPagesMeasuresHowThisNetwork =>
      'می‌سنجد این شبکه با ترافیک چگونه رفتار می‌کند: UDP و پاسخ‌های DNS و نام‌های TLS (SNI) و IPv6. فقط‌خواندنی — چیزی تغییر نمی‌کند.';

  @override
  String get emberAutomationPagesRetryChecks => 'تلاش دوبارهٔ بررسی‌ها';

  @override
  String get emberAutomationPagesRunChecks => 'اجرای بررسی‌ها';

  @override
  String get emberAppLockRalysndEmberIsLocked => 'Ralysnd Ember قفل است';

  @override
  String emberAppLockTooManyWrongPins(String _cooldownLeft) {
    return 'پین‌های اشتباه زیادی — $_cooldownLeft ثانیه صبر کنید';
  }

  @override
  String get emberAppLockWrongPinTryAgain => 'پین اشتباه — دوباره تلاش کنید';

  @override
  String get emberAppLockEnterYourPin4 =>
      'برای ادامه پین خود را وارد کنید (4 تا 6 رقم)';

  @override
  String get emberAppLockConfirmPin => 'تأیید پین';

  @override
  String emberAppLockDigit(String key) {
    return 'رقم $key';
  }

  @override
  String get emberAppLockUseFingerprintOrFace => 'استفاده از اثر انگشت یا چهره';

  @override
  String get emberAppLockBiometricDidnTMatch =>
      'زیست‌سنجی تطابق نکرد — پین خود را وارد کنید';

  @override
  String get emberAppLockIfYouForgetThe =>
      'اگر پین را فراموش کردید، نصب دوبارهٔ برنامه آن را پاک می‌کند — پیکربندی‌های شما در دادهٔ برنامه زندگی می‌کنند و با آن حذف می‌شوند.';

  @override
  String get emberAppLockTheCurrentPinIs =>
      'پین کنونی اشتباه است — تلاش‌های زیادی؛ صبر کنید تا خنک‌سازی قفل بگذرد.';

  @override
  String get emberAppLockTheCurrentPinIs2 => 'پین کنونی اشتباه است.';

  @override
  String get emberAppLockAPinAskedWhen =>
      'یک پین که هنگام باز شدن برنامه پرسیده می‌شود. دست‌های گاه‌به‌گاه را از برنامه بیرون نگه می‌دارد — یک خزانه نیست: هر کسی با گوشی و زمان کافی می‌تواند دادهٔ برنامه را پاک کند و از نو شروع کند. فقط هش پین ذخیره می‌شود، هرگز خود پین نه. بازکردن با اثر انگشت یا چهره در زیر وقتی یک پین تنظیم شده در دسترس است — پین همیشه اگر زیست‌سنجی ناموفق شود همچنان کار می‌کند.';

  @override
  String get emberAppLockCurrentPin => 'پین کنونی';

  @override
  String get emberAppLockNewPin46 => 'پین تازه (4 تا 6 رقم)';

  @override
  String get emberAppLockPin46Digits => 'پین (4 تا 6 رقم)';

  @override
  String get emberAppLockChangePin => 'تغییر پین';

  @override
  String get emberAppLockSetPin => 'تنظیم پین';

  @override
  String get emberAppLockTooManyWrongPins2 =>
      'پین‌های اشتباه زیادی — صبر کنید تا خنک‌سازی قفل بگذرد.';

  @override
  String get emberAppLockAPinIs4 => 'یک پین 4 تا 6 رقم است، فقط رقم.';

  @override
  String get emberAppLockPinSetItIs =>
      'پین تنظیم شد. هنگام باز شدن برنامه پرسیده می‌شود.';

  @override
  String get emberAppLockRemovePin => 'حذف پین';

  @override
  String get emberAppLockAppLockRemoved => 'قفل برنامه حذف شد.';

  @override
  String get emberAppLockBiometricUnlock => 'بازکردن زیست‌سنجی';

  @override
  String get emberAppLockCheckingThisDevice => 'در حال بررسی این دستگاه…';

  @override
  String get emberAppLockFingerprintOrFaceInstead =>
      'اثر انگشت یا چهره به‌جای پین وقتی برنامه باز می‌شود. پین همیشه همچنان کار می‌کند.';

  @override
  String get emberAppLockBiometricsArenTAvailable =>
      'زیست‌سنجی روی این دستگاه در دسترس نیست — ابتدا یک اثر انگشت یا چهره در تنظیمات اندروید تنظیم کنید.';

  @override
  String get emberAetherPagesWarpInWarp => 'WARP در WARP';

  @override
  String get emberAetherPagesMasqueInMasque => 'MASQUE در MASQUE';

  @override
  String get emberAetherPagesCloudflareWarp => 'CLOUDFLARE · WARP';

  @override
  String get emberAetherPagesCloudflareMasque => 'CLOUDFLARE · MASQUE';

  @override
  String get emberAetherPagesCloudflareWireguard => 'CLOUDFLARE · WIREGUARD';

  @override
  String get emberAetherPagesCloudflareWarpInWarp =>
      'CLOUDFLARE · WARP IN WARP';

  @override
  String get emberAetherPagesCloudflareMasqueInMasque =>
      'CLOUDFLARE · MASQUE IN MASQUE';

  @override
  String emberAetherPagesEndpoint(String server, String value) {
    return 'نقطهٔ پایانی $server$value';
  }

  @override
  String get emberAetherPagesIdentityReadyTheEngine =>
      'هویت آماده است — موتور هنگام اتصال اسکن می‌کند و یک نقطهٔ پایانی انتخاب می‌کند.';

  @override
  String get emberAetherPagesNoIdentityYetThe =>
      'هنوز هویتی نیست — اولین اتصال یکی ثبت می‌کند (رایگان و ناشناس).';

  @override
  String emberAetherPagesObfuscation(String profile) {
    return 'مبهم‌سازی: $profile';
  }

  @override
  String emberAetherPagesMostProbesFailedWith(String probeTopReason) {
    return 'بیشتر کاوش‌ها ناموفق بودند با: $probeTopReason';
  }

  @override
  String get emberAetherPagesTheEngineStillReports =>
      'موتور هنوز این نشست را برقرار گزارش می‌کند، اما بررسی‌های مکرر از طریق آن ناموفق‌اند — شاید تونل دیگر ترافیک حمل نمی‌کند.';

  @override
  String get emberAetherPagesDeepSearch => 'جستجوی عمیق';

  @override
  String get emberAetherPagesExitUnverified => 'خروجی تأییدنشده';

  @override
  String get emberAetherPagesWarp => 'WARP ؟';

  @override
  String get emberAetherPagesTheTunnelIsCarrying =>
      'تونل ترافیک شما را حمل می‌کند، اما بررسی خروجی پاسخ نداد، پس خروجی به‌عنوان WARP تأیید نشده است.';

  @override
  String emberAetherPagesLastCheck(String error) {
    return 'آخرین بررسی: $error';
  }

  @override
  String get emberAetherPagesTheEngineReportedAn =>
      'موتور یک خطا گزارش کرد — جزئیات در گزارش موتور است.';

  @override
  String get emberAetherPagesShowAll => 'نمایش همه';

  @override
  String get emberAetherPagesRegisterBothWarpSlots =>
      'هر دو شیار WARP را ثبت کن، نقاط پایانی‌شان را اسکن کن و برنده‌ها را یکجا سنجاق کن.';

  @override
  String get emberAetherPagesQuickStartRunning => 'شروع سریع در حال اجراست…';

  @override
  String get emberAetherPagesQuickStart => 'شروع سریع';

  @override
  String get emberAetherPagesQuickStartFinished => 'شروع سریع تمام شد';

  @override
  String get emberAetherPagesQuickStartCouldNot => 'شروع سریع اجرا نشد';

  @override
  String get emberAetherPagesCloudflareWarp2 => 'Cloudflare WARP';

  @override
  String get emberAetherPagesWarpRunsOverWireguard =>
      'WARP روی WireGuard اجرا می‌شود — برای این شیار انتقال حاملی برای انتخاب نیست.';

  @override
  String get emberAetherPagesScanProfile => 'پروفایل اسکن';

  @override
  String get emberAetherPagesNoiseProfile => 'پروفایل نویز';

  @override
  String get emberAetherPagesAddressFamily => 'خانوادهٔ نشانی';

  @override
  String emberAetherPagesPinnedEndpoint(String peer) {
    return 'نقطهٔ پایانی سنجاق‌شده $peer';
  }

  @override
  String emberAetherPagesBestEndpoint(String server, String value) {
    return 'بهترین نقطهٔ پایانی: $server$value';
  }

  @override
  String get emberAetherPagesTheScanFinished => 'اسکن تمام شد';

  @override
  String get emberAetherPagesTheScanFailed => 'اسکن ناموفق بود';

  @override
  String get emberAetherPagesPinScannedEndpoint =>
      'سنجاق کردن نقطهٔ پایانی اسکن‌شده';

  @override
  String get emberAetherPagesTheRegisteredWarpIdentity =>
      'هویت ثبت‌شدهٔ WARP دور انداخته می‌شود. اتصال بعدی یکی تازه ثبت می‌کند.';

  @override
  String get emberAetherPagesIdentityClearedTheNext =>
      'هویت پاک شد — اتصال بعدی یکی تازه ثبت می‌کند';

  @override
  String get emberAetherPagesProtocol => 'پروتکل';

  @override
  String get emberAetherPagesCloudflareWarpOverWireguard =>
      'Cloudflare WARP روی WireGuard، نقاط پایانی اسکن‌شده.';

  @override
  String get emberAetherPagesTwoNestedWarpTunnels =>
      'دو تونل WARP تودرتو — درونی خروجی بیرونی را پنهان می‌کند.';

  @override
  String get emberAetherPagesTwoNestedMasqueTunnels =>
      'دو تونل MASQUE تودرتو روی یک حامل — یک نشانی خروجی متفاوت.';

  @override
  String get emberAetherPagesCloudflareWarpOverMasque =>
      'Cloudflare WARP روی MASQUE (HTTP/3 یا HTTP/2)، با پروفایل نویز فایروال.';

  @override
  String get emberAetherPagesTransport => 'انتقال';

  @override
  String get emberAetherPagesRemembersTheCarrierThat =>
      'حاملی را که روی این شبکه کار کرد به یاد می‌سپارد — HTTP/2 آنجا که همان متصل شد، وگرنه HTTP/3.';

  @override
  String get emberAetherPagesFragmentTheHttp2 => 'تکه‌بندی دست‌دهی HTTP/2';

  @override
  String get emberAetherPagesKeepaliveSeconds => 'Keepalive (ثانیه)';

  @override
  String get emberAetherPagesResetIdentities => 'بازنشانی هویت‌ها';

  @override
  String get emberAetherPagesResetIdentities2 => 'هویت‌ها بازنشانی شوند؟';

  @override
  String get emberAetherPagesTheRegisteredIdentitiesAre =>
      'هویت‌های ثبت‌شده دور انداخته می‌شوند. اتصال بعدی تازه‌هایی ثبت می‌کند.';

  @override
  String get emberAetherPagesIdentitiesClearedTheNext =>
      'هویت‌ها پاک شدند — اتصال بعدی تازه‌هایی ثبت می‌کند';

  @override
  String get emberAetherPagesEchEncryptedClientHello =>
      'ECH (ClientHello رمزگذاری‌شده)';

  @override
  String get emberAetherPagesHandedToTheEngine =>
      'همان‌طور که هست به موتور داده می‌شود. برای پیش‌فرض موتور خالی بگذارید.';

  @override
  String get emberAetherPagesEngineDefault => 'پیش‌فرض موتور';

  @override
  String get emberAetherPagesWarpOptions => 'گزینه‌های WARP';

  @override
  String get emberAetherPagesMasqueOptions => 'گزینه‌های MASQUE';

  @override
  String get emberAetherPagesFragmentAppliesWhenA =>
      'تکه‌بندی وقتی اعمال می‌شود که یک انتقال ثابت HTTP/2 انتخاب شده باشد — خودکار نردبان خودش را می‌پیماید.';

  @override
  String get emberAetherPagesCustomValueSet => 'مقدار سفارشی تنظیم شد';

  @override
  String get emberAetherPagesEdit => 'ویرایش';

  @override
  String get emberAetherPagesCleanIpScanner => 'اسکنر IP پاک';

  @override
  String get emberAetherPagesFindACloudflareEdge =>
      'یک لبهٔ Cloudflare بیابید که از این شبکه پاسخ دهد و آن را به‌عنوان نقطهٔ پایانی این موتور سنجاق کنید.';

  @override
  String get emberAetherPagesOpenTheCfScanner => 'باز کردن اسکنر CF';

  @override
  String get emberAetherPagesEmberwarpProfile => 'پروفایل EmberWarp';

  @override
  String get emberAetherPagesADifferentSlotThe =>
      'یک شیار متفاوت: کارت مستقل EmberWarp و لایهٔ زیرین V2Ray. تنظیماتش در صفحهٔ خودشان زندگی می‌کنند.';

  @override
  String get emberAetherPagesOpenEmberwarpSettings =>
      'باز کردن تنظیمات EmberWarp';

  @override
  String get emberAetherPagesWarpEndpoints => 'نقاط پایانی WARP';

  @override
  String emberAetherPagesCurrentEndpoint(String server, String value) {
    return 'نقطهٔ پایانی کنونی: $server$value';
  }

  @override
  String emberAetherPagesLastScanPicked(String server, String value) {
    return 'آخرین اسکن $server$value را انتخاب کرد';
  }

  @override
  String get emberAetherPagesNoEndpointYetThe =>
      'هنوز نقطهٔ پایانی‌ای نیست — موتور هنگام اتصال لبهٔ Cloudflare را اسکن می‌کند و سریع‌ترین حامل ترافیک را نگه می‌دارد.';

  @override
  String emberAetherPagesScanningTriesModeOver(
    String _scanLabel,
    String value,
    String value2,
  ) {
    return 'اسکن حالت $_scanLabel را روی $value$value2 امتحان می‌کند.';
  }

  @override
  String get emberAetherPagesScanNow => 'اسکن اکنون';

  @override
  String emberAetherPagesBestEndpoint2(String server) {
    return 'بهترین نقطهٔ پایانی: $server';
  }

  @override
  String get emberAetherPagesDisconnectBeforeScanning => 'پیش از اسکن قطع کنید';

  @override
  String get emberAetherPagesDisconnectBeforeScanning2 =>
      'پیش از اسکن قطع کنید';

  @override
  String get emberAetherPagesPinThisEndpoint => 'سنجاق کردن این نقطهٔ پایانی';

  @override
  String get emberAetherPagesUnpinEndpoint => 'برداشتن سنجاق نقطهٔ پایانی';

  @override
  String get emberAetherPagesCloudflareWarpFree => 'Cloudflare WARP • رایگان';

  @override
  String get emberAetherPagesNoAccountTheEngine =>
      'بدون حساب — موتور یک هویت ناشناس WARP روی این دستگاه ثبت می‌کند و نگه می‌دارد. هویت فقط روی این دستگاه زندگی می‌کند: نمی‌تواند خروجی گرفته یا منتقل شود و یک دستگاه تازه یکی تازه ثبت می‌کند.';

  @override
  String get emberAetherPagesIdentityRegisteredOnThis =>
      'هویت: روی این دستگاه ثبت شد';

  @override
  String get emberAetherPagesIdentityNotRegisteredYet =>
      'هویت: هنوز ثبت نشده است';

  @override
  String emberAetherPagesExit(String value, String value2, String value3) {
    return 'خروجی: $value$value2$value3';
  }

  @override
  String get emberAssistantPageAssistantReadsAreOn =>
      'خواندن‌های دستیار روشن است: یک دستیار می‌تواند بررسی‌های زیر را اجرا کند.';

  @override
  String get emberAssistantPageAssistantReadsAreOff =>
      'خواندن‌های دستیار خاموش است: یک دستیار نمی‌تواند چیزی را بررسی کند. «دستیار می‌تواند بررسی کند» را در تنظیمات روشن کنید تا اجازه دهید.';

  @override
  String get emberAssistantPageAssistantChangesAreOn =>
      'تغییرات دستیار روشن است: یک دستیار می‌تواند خروجی را عوض کند.';

  @override
  String get emberAssistantPageAssistantChangesAreOff =>
      'تغییرات دستیار خاموش است: یک دستیار نمی‌تواند خروجی را عوض کند. «دستیار می‌تواند خروجی‌ها را عوض کند» را در تنظیمات روشن کنید تا اجازه دهید.';

  @override
  String get emberAssistantPageHostToCheck => 'هاست برای بررسی';

  @override
  String get emberAssistantPageCheckAddress => 'بررسی نشانی';

  @override
  String emberAssistantPageThroughTheTunnel(String value) {
    return 'از طریق تونل: $value';
  }

  @override
  String emberAssistantPageDirect(String value) {
    return 'مستقیم: $value';
  }

  @override
  String get emberAssistantPageExitInfo => 'اطلاعات خروجی';

  @override
  String get emberAssistantPageNoExits => 'خروجی‌ای نیست.';

  @override
  String get emberAssistantPageListExits => 'فهرست خروجی‌ها';

  @override
  String emberBatteryReportMin(String minutes) {
    return '$minutes دقیقه';
  }

  @override
  String emberBatteryReportH(String hours) {
    return '$hours ساعت';
  }

  @override
  String emberBatteryReportHMin(String hours, String rest) {
    return '$hours ساعت $rest دقیقه';
  }

  @override
  String get emberBatteryReportBatteryUsage => 'مصرف باتری';

  @override
  String get emberBatteryReportAndroidDoesNotTell =>
      'اندروید به یک برنامه نمی‌گوید خود برنامه چقدر باتری استفاده کرده است. آنچه این گزارش می‌سنجد سطح باتری دستگاه هنگام شروع و پایان هر نشست است — چون Ember هر بار یک موتور اجرا می‌کند، آن تخلیه به موتوری نسبت داده می‌شود که متصل بود. صفحه، برنامه‌های دیگر و رادیوها همان پنجره را به اشتراک می‌گذارند، پس این اعداد را یک برآورد برای مقایسهٔ موتورها بدانید، نه یک خوانش کنتور.';

  @override
  String get emberBatteryReportNoSessionsRecordedYet =>
      'هنوز نشستی ثبت نشده است. نشست‌های 30 ثانیه یا طولانی‌تر وقتی این گزارش روشن است ثبت می‌شوند.';

  @override
  String get emberBatteryReportClearHistory => 'پاک کردن تاریخچه';

  @override
  String emberBatteryReportSessionConnected(
    String sessions,
    String value,
    String formatBatteryDuration,
  ) {
    return '$sessions نشست$value · $formatBatteryDuration متصل';
  }

  @override
  String get emberBatteryReportBatteryLevelWasNot =>
      'سطح باتری برای این نشست‌ها خوانا نبود.';

  @override
  String emberBatteryReportBatteryGainedInThese(String value, String value2) {
    return 'باتری در این پنجره‌ها به دست آمد: +$value% (دستگاه در حال شارژ بود)$value2';
  }

  @override
  String emberBatteryReportBatteryDrainedInThese(
    String drainedPct,
    String value,
  ) {
    return 'باتری در این پنجره‌ها تخلیه شد: $drainedPct%$value';
  }

  @override
  String emberDailyReportPageProblemsRecordedTodayThe(
    String year,
    String value,
    String value2,
  ) {
    return 'مشکلات ثبت‌شده امروز ($year-$value-$value2). ژورنال 7 روز غلتان نگه می‌دارد و هرگز نشانی‌ها، پیوندها یا اعتبارنامه‌ها را ثبت نمی‌کند — فقط نوع مشکل، روی کدام پیکربندی نام‌دار، و چرا.';
  }

  @override
  String get emberDailyReportPageSendProblemReport => 'فرستادن گزارش مشکل';

  @override
  String get emberDailyReportPageEmberProblemReport => 'گزارش مشکل Ember';

  @override
  String get emberDailyReportPageNoProblemsRecordedToday =>
      'امروز مشکلی ثبت نشده است.';

  @override
  String get emberDailyReportPageShareReport => 'اشتراک‌گذاری گزارش';

  @override
  String get emberDailyReportPageEmberDailyProblemReport =>
      'گزارش روزانهٔ مشکل Ember';

  @override
  String get emberDailyReportPageChasingAProblemRight =>
      'هم‌اکنون دنبال یک مشکل می‌گردید؟ برای 10 دقیقه گزارش‌های دقیق جمع کنید: سطح گزارش هسته به debug می‌رود (از اتصال بعدی) تا وقتی ژورنال ثبت می‌کند، سپس گزارش بالا را بفرستید.';

  @override
  String get emberDailyReportPageCollectDetailedLogsFor =>
      'جمع‌آوری گزارش‌های دقیق برای 10 دقیقه';

  @override
  String emberDailyReportPageDetailedLoggingOnLeft(String mmss) {
    return 'گزارش‌گیری دقیق روشن است — $mmss باقی مانده. اکنون مشکل را بازتولید کنید؛ رویدادهایش در گزارش می‌نشینند.';
  }

  @override
  String get emberDailyReportPageSendReportNow => 'فرستادن گزارش اکنون';

  @override
  String get emberDiagnosticsQrDialogNoLocalNetworkAddress =>
      'نشانی شبکهٔ محلی‌ای یافت نشد.';

  @override
  String get emberDiagnosticsQrDialogTheDiagnosticsServerCould =>
      'سرور عیب‌یابی شروع نشد.';

  @override
  String get emberDiagnosticsQrDialogPullDiagnostics => 'کشیدن عیب‌یابی';

  @override
  String get emberDiagnosticsQrDialogScanThisCodeFrom =>
      'این کد را از دستگاه دیگری روی همان شبکه اسکن کنید تا گزارش مشکل را بکشید. گزارش شامل نام پروفایل‌ها و دلایل شکست شماست (هرگز گزارش خام، نشانی یا گذرواژه نه)، و تا وقتی این دیالوگ باز است روی شبکهٔ محلی به‌صورت متن ساده به اشتراک گذاشته می‌شود — برای حداکثر 4 دانلود یا 10 دقیقه.';

  @override
  String get emberDiagnosticsQrDialogClose => 'بستن';

  @override
  String get emberEffectiveJsonPageWhatTheCoreActually =>
      'آنچه هسته واقعاً برای این پروفایل اجرا می‌کند، در برابر آنچه ذخیره شده مقایسه شده است.';

  @override
  String get emberEffectiveJsonPageChangesNone => 'تغییرات: هیچ';

  @override
  String emberEffectiveJsonPageChanges(String length) {
    return 'تغییرات ($length)';
  }

  @override
  String get emberEffectiveJsonPageTheEffectiveConfigMatches =>
      'پیکربندی مؤثر فیلدبه‌فیلد با JSON ذخیره‌شده تطابق می‌کند.';

  @override
  String get emberEffectiveJsonPageEffectiveConfig => 'پیکربندی مؤثر';

  @override
  String get emberEffectiveJsonPageStoredProfileJson =>
      'JSON پروفایل ذخیره‌شده';

  @override
  String emberEffectiveJsonPageFrom(String summarizeChangeValue) {
    return 'از: $summarizeChangeValue';
  }

  @override
  String emberEffectiveJsonPageTo(String summarizeChangeValue) {
    return 'به: $summarizeChangeValue';
  }

  @override
  String emberEffectiveJsonPageReason(String reason) {
    return 'دلیل: $reason';
  }

  @override
  String get emberAccountsAccountsAreSavedBut =>
      'حساب‌ها ذخیره شده‌اند، اما همه خاموش‌اند';

  @override
  String get emberAccountsTheMozillaCoreIs =>
      'هستهٔ Mozilla هنوز آماده نیست — لحظه‌ای دیگر دوباره تلاش کنید.';

  @override
  String get emberAccountsTurnedOff => 'خاموش شد';

  @override
  String emberAccountsRemoveTheAccountSigns(String email) {
    return '$email حذف شود؟ حساب روی این دستگاه از سیستم خارج می‌شود.';
  }

  @override
  String get emberAccountsTurnOff => 'خاموش کردن';

  @override
  String get emberAccountsTurnOn => 'روشن کردن';

  @override
  String get emberAccountsQuotaNotReadYet =>
      'سهمیه هنوز خوانده نشده است — آن را از منوی ⋯ تازه کنید.';

  @override
  String get emberAccountsUnlimitedPlan => 'طرح نامحدود';

  @override
  String emberAccountsOfUsed(
    String fmtGigabytes,
    String fmtGigabytes2,
    String value,
  ) {
    return '$fmtGigabytes از $fmtGigabytes2 استفاده شد$value';
  }

  @override
  String get emberAccountsARefreshOfThis =>
      'یک تازه‌سازی این اشتراک می‌تواند پیکربندی‌های حذف‌شده را برگرداند.';

  @override
  String emberAccountsRemovedConfig(String latDigits, String value) {
    return '$latDigits پیکربندی$value حذف شد';
  }

  @override
  String emberAccountsDeleteAndRemoveIts(String name) {
    return '«$name» حذف شود و پیکربندی‌هایش حذف شوند؟ این کار برگشت‌ناپذیر است.';
  }

  @override
  String get emberAccountsSubscriptionUrlCopied => 'URL اشتراک کپی شد';

  @override
  String get emberAccountsThisGroupHasNo =>
      'این گروه پیکربندی‌ای برای خروجی ندارد';

  @override
  String emberAccountsExportedToTheClipboard(String latDigits, String value) {
    return '$latDigits $value به کلیپ‌بورد خروجی گرفته شد';
  }

  @override
  String emberAccountsAllSubscriptionsUpdated(String latDigits) {
    return 'همهٔ $latDigits اشتراک به‌روز شدند';
  }

  @override
  String emberAccountsUpdatedFailed(String latDigits, String latDigits2) {
    return '$latDigits به‌روز شد، $latDigits2 ناموفق بود';
  }

  @override
  String get emberAccountsAdd => '+ افزودن';

  @override
  String get emberAccountsUpdatedJustNow => 'همین حالا به‌روز شد';

  @override
  String emberAccountsUpdatedMinAgo(String latDigits) {
    return '$latDigits دقیقه پیش به‌روز شد';
  }

  @override
  String emberAccountsUpdatedHAgo(String latDigits) {
    return '$latDigits ساعت پیش به‌روز شد';
  }

  @override
  String emberAccountsUpdatedDAgo(String latDigits) {
    return '$latDigits روز پیش به‌روز شد';
  }

  @override
  String emberAccountsNodes(String latDigits) {
    return '$latDigits گره';
  }

  @override
  String get emberAccountsKeepOnlyTheFastestu2026 => 'فقط سریع‌ترین‌ها بمانند…';

  @override
  String get emberAccountsShareAsQrCode => 'اشتراک‌گذاری به‌صورت کد QR';

  @override
  String get emberAccountsEditSubscriptionu2026 => 'ویرایش اشتراک…';

  @override
  String get emberAccountsCopySubscriptionUrl => 'کپی URL اشتراک';

  @override
  String get emberAccountsExportThisGroup => 'خروجی این گروه…';

  @override
  String get emberAccountsNoWorkingNodesEvery =>
      'گره کارایی نیست — هر پیکربندی آزموده‌شده ناموفق بود';

  @override
  String emberAccountsOfTestedNodesWorking(
    String latDigits,
    String latDigits2,
  ) {
    return '$latDigits از $latDigits2 گره آزموده‌شده کار می‌کنند';
  }

  @override
  String get emberAccountsExpiresToday => 'امروز منقضی می‌شود';

  @override
  String emberAccountsOfUsedLeft(
    String fmtBytes,
    String fmtBytes2,
    String fmtBytes3,
    String value,
  ) {
    return '$fmtBytes از $fmtBytes2 استفاده شد · $fmtBytes3 باقی‌مانده$value';
  }

  @override
  String get emberAccountsRunningLowRenewOr =>
      'در حال اتمام است — پیش از تمام شدن تمدید یا تعویض کنید.';

  @override
  String emberAccountsExpires(String value) {
    return 'انقضا $value';
  }

  @override
  String get emberAccountsUpdate => 'به‌روزرسانی';

  @override
  String get emberAccountsPrune => 'هرس';

  @override
  String get emberAccountsBalancer => 'متوازن‌ساز';

  @override
  String get emberAccountsThisSubscriptionAddressUses =>
      'این نشانی اشتراک از http ساده استفاده می‌کند، نه https. خود نشانی یک کلید خصوصی است و هر کسی در مسیر شبکه — از جمله اپراتور — می‌تواند آن و پیکربندی‌هایی را که برمی‌گرداند بخواند یا جایگزین کند. فقط اگر به شبکه‌ای که روی آن هستید اعتماد دارید اضافه کنید.';

  @override
  String get emberAccountsEditSubscription => 'ویرایش اشتراک';

  @override
  String get emberAccountsAdvancedU25b4 => 'پیشرفته ▴';

  @override
  String get emberAccountsAdvancedU25be => 'پیشرفته ▾';

  @override
  String get emberAccountsDeviceIdHwidOnly =>
      'شناسهٔ دستگاه (HWID) — فقط اگر پنل یکی خواست';

  @override
  String get emberAccountsFallbackUrlTriedWhen =>
      'URL جایگزین — وقتی اصلی ناموفق شد امتحان می‌شود';

  @override
  String get emberAccountsExtraHeadersOnePer =>
      'هدرهای اضافی — در هر خط یکی، Name: value';

  @override
  String get emberAccountsCertificatePinSha256 =>
      'پین گواهی (SHA-256) — اختیاری';

  @override
  String get emberAccountsProviderDnsForThis =>
      'DNS ارائه‌دهنده — برای نام سرورهای این اشتراک (اختیاری)';

  @override
  String emberAccountsCertificateSha256(String offeredPin) {
    return 'SHA-256 گواهی: $offeredPin';
  }

  @override
  String get emberAccountsTrustThisCertificateAnd =>
      'به این گواهی اعتماد کن و دوباره تلاش کن';

  @override
  String get emberAccountsSubscriptionUpdated => 'اشتراک به‌روز شد';

  @override
  String get emberAccountsFreeVerifiedPoolsV2go =>
      'استخرهای تأییدشدهٔ رایگان (v2go)';

  @override
  String get emberAccountsPublicConfigsTheV2go =>
      'پیکربندی‌های عمومی‌ای که پروژهٔ v2go هر ساعت زنده می‌آزماید و فقط تا وقتی ترافیک حمل می‌کنند دوباره منتشر می‌کند. سرورها متعلق به اشخاص ثالث ناشناخته‌اند — برای آنلاین شدن خوب‌اند، هرگز برای چیز خصوصی نه. روی یکی بزنید تا فرم پر شود؛ تا تأیید نکنید چیزی اضافه نمی‌شود.';

  @override
  String get emberAccountsV2goU2014 => 'v2go — ';

  @override
  String get emberAccountsSaveChanges => 'ذخیرهٔ تغییرات';

  @override
  String get emberAccountsEnterTheSubscriptionUrl =>
      'ابتدا URL اشتراک را وارد کنید.';

  @override
  String get emberLogsPageLogs => 'گزارش‌ها';

  @override
  String get emberLogsPageV2rayWireguard => 'V2Ray و WireGuard';

  @override
  String get emberLogsPageCoreLogTunnelLog =>
      'گزارش هسته، گزارش تونل و رکورد خرابی بومی';

  @override
  String get emberLogsPageSessionLogAndConnection => 'گزارش نشست و رد اتصال';

  @override
  String get emberLogsPageCoreLog => 'گزارش هسته';

  @override
  String get emberLogsPageDiagnosticsPull => 'کشیدن عیب‌یابی';

  @override
  String get emberLogsPagePullDiagnosticsByQr => 'کشیدن عیب‌یابی با کد QR';

  @override
  String get emberLogsPageServeTheProblemReport =>
      'گزارش مشکل را روی این شبکه پشت یک کد یکبارمصرف سرو بده — بدون گزارش خام';

  @override
  String get emberLogsPageIfTheAppOr =>
      'اگر برنامه یا یک موتور بد رفتار کرد، گزارش V2Ray و WireGuard اولین جایی است که باید نگاه کرد — هر وقت رکورد خرابی بومی‌ای نوشته شده باشد با آن پایان می‌یابد.';

  @override
  String get emberSyncPsiphonSettings => 'تنظیمات Psiphon';

  @override
  String get emberSyncTheSyncResponseIs =>
      'پاسخ همگام‌سازی برای پذیرش امن خیلی بزرگ است.';

  @override
  String get emberSyncGithubRejectedTheToken =>
      'GitHub توکن را رد کرد. بررسی کنید یک توکن دسترسی شخصی با دامنهٔ «gist» باشد.';

  @override
  String get emberSyncTheSyncGistWas =>
      'gist همگام‌سازی یافت نشد. ابتدا از دستگاهی که پیکربندی‌های شما را دارد push کنید.';

  @override
  String emberSyncGithubAnsweredWithAn(String status) {
    return 'GitHub با یک خطا پاسخ داد ($status).';
  }

  @override
  String get emberSyncPasteAGithubToken => 'ابتدا یک توکن GitHub بچسبانید.';

  @override
  String get emberSyncRalysndEmberEncryptedConfig =>
      'Ralysnd Ember — همگام‌سازی رمزگذاری‌شدهٔ پیکربندی';

  @override
  String get emberSyncCouldNotReachGithub =>
      'به GitHub نرسید. اتصال را بررسی کنید و دوباره تلاش کنید.';

  @override
  String get emberSyncNoSyncGistIs =>
      'هنوز gist همگام‌سازی‌ای روی این دستگاه تنظیم نشده است. ابتدا از دستگاه دیگری push کنید، یا شناسهٔ gist آن را در زیر بچسبانید.';

  @override
  String get emberSyncTheGistHoldsNo => 'gist هیچ فایل پشتیبان Emberای ندارد.';

  @override
  String get emberSyncTheBackupCouldNot =>
      'پشتیبان باز نشد — گذرواژهٔ همگام‌سازی اشتباه است، یا فایل آسیب دیده است.';

  @override
  String get emberSyncSomethingWentWrongTry =>
      'چیزی اشتباه شد. دوباره تلاش کنید.';

  @override
  String get emberSyncYourConfigsSubscriptionsAnd =>
      'پیکربندی‌ها، اشتراک‌ها و تنظیمات V2Ray شما، رمزگذاری‌شده با گذرواژه‌ای که فقط شما می‌دانید، در یک gist مخفی در حساب GitHub خودتان ذخیره شده است. از یک دستگاه push کنید، روی دیگری pull کنید. گذرواژه هرگز ذخیره نمی‌شود؛ توکن در خزانهٔ امن keystore این دستگاه نگه داشته می‌شود (ساخت 2116) و فقط به api.github.com فرستاده می‌شود.';

  @override
  String get emberSyncOpenvpnProfilesPsiphonSettings =>
      'پروفایل‌های OpenVPN، تنظیمات Psiphon و گزینه‌های WARP/MASQUE نیز سفر می‌کنند. آنچه هرگز سفر نمی‌کند: نام‌های کاربری و گذرواژه‌های OpenVPN (در خزانهٔ هر دستگاه می‌مانند)، حساب Mozilla و گذرنامه و تنظیمات هسته، هویت Aether و نتایج اسکن، فهرست سرور Lantern، پروفایل OpenVPN انتخاب‌شده، تاریخچهٔ ترافیک، گزارش باتری و توکن GitHub.';

  @override
  String get emberSyncGithubTokenGistScope => 'توکن GitHub (دامنهٔ gist)';

  @override
  String get emberSyncTheSecureVaultRefused =>
      'خزانهٔ امن این توکن را رد کرد — ذخیره نشده است و در اجرای بعدی از بین می‌رود. دوباره بچسبانیدش.';

  @override
  String get emberSyncGistIdSetBy => 'شناسهٔ gist (با اولین push تنظیم می‌شود)';

  @override
  String get emberSyncPasteAGistId =>
      'یک شناسهٔ gist بچسبانید تا از آن pull کنید';

  @override
  String get emberSyncSyncPassword => 'گذرواژهٔ همگام‌سازی';

  @override
  String get emberSyncTheSamePasswordOn => 'همان گذرواژه روی هر دستگاه';

  @override
  String get emberSyncPushToGithub => 'Push به GitHub';

  @override
  String get emberSyncEnterASyncPassword =>
      'ابتدا یک گذرواژهٔ همگام‌سازی وارد کنید.';

  @override
  String get emberSyncTheSavedDataCould =>
      'دادهٔ ذخیره‌شده خوانده نشد، پس چیزی push نشد.';

  @override
  String get emberSyncPushedYourOtherDevices =>
      'Push شد. دستگاه‌های دیگر شما اکنون می‌توانند pull کنند.';

  @override
  String get emberSyncPullFromGithub => 'Pull از GitHub';

  @override
  String get emberSyncReplaceThisDeviceS =>
      'پیکربندی‌های این دستگاه جایگزین شوند؟';

  @override
  String get emberSyncPullingReplacesTheConfigs =>
      'Pull کردن پیکربندی‌ها، اشتراک‌ها و تنظیمات V2Ray روی این دستگاه را با نسخهٔ همگام‌شده جایگزین می‌کند.';

  @override
  String get emberSyncPulledAndRestored => 'Pull و بازیابی شد.';

  @override
  String emberSyncPulledAndRestoredBut(String value) {
    return 'Pull و بازیابی شد — اما این بخش‌ها اعمال نشدند: $value.';
  }

  @override
  String get emberSyncTheSyncedFileIs =>
      'فایل همگام‌شده پشتیبانی نیست که این ساخت بتواند بخواند.';

  @override
  String emberSyncLastSync(String _syncStamp) {
    return 'آخرین همگام‌سازی: $_syncStamp';
  }

  @override
  String emberUpdaterBuild(String build) {
    return 'ساخت $build';
  }

  @override
  String emberUpdaterRelease(String tag) {
    return 'نسخهٔ $tag';
  }

  @override
  String get emberUpdaterNotFound => 'یافت نشد';

  @override
  String get emberUpdaterNoUpdateInformationCame =>
      'اطلاعات به‌روزرسانی‌ای از GitHub برنگشت. بعداً دوباره تلاش کنید.';

  @override
  String get emberUpdaterThisAppSOwn =>
      'شمارهٔ ساخت خود این برنامه خوانده نشد، پس بررسی نمی‌تواند بگوید به‌روزرسانی‌ای وجود دارد یا نه.';

  @override
  String get emberUpdaterCouldNotReachGithub =>
      'به GitHub نرسید. اتصال را بررسی کنید و دوباره تلاش کنید.';

  @override
  String get emberUpdaterGithubTookTooLong =>
      'GitHub خیلی طول کشید تا پاسخ دهد. دوباره تلاش کنید.';

  @override
  String get emberUpdaterTheUpdateCheckFailed =>
      'بررسی به‌روزرسانی ناموفق بود. دوباره تلاش کنید.';

  @override
  String get emberUpdaterFeedAnsweredWithAn => 'فید با یک خطا پاسخ داد';

  @override
  String get emberUpdaterFeedResponseTooLarge => 'پاسخ فید خیلی بزرگ است';

  @override
  String get emberUpdaterTheDownloadAddressWas => 'نشانی دانلود رد شد';

  @override
  String get emberUpdaterDownloadAnsweredWithAn => 'دانلود با یک خطا پاسخ داد';

  @override
  String get emberUpdaterTheUpdateSDownload =>
      'نشانی دانلود به‌روزرسانی یک نشانی GitHub نبود، پس رد شد.';

  @override
  String get emberUpdaterTheDownloadGrewPast =>
      'دانلود از اندازهٔ نسخه گذشت و دور انداخته شد.';

  @override
  String get emberUpdaterTheDownloadWasIncomplete =>
      'دانلود ناقص بود — بخش گرفته‌شده نگه داشته می‌شود و دانلود آن را ازسر می‌گیرد.';

  @override
  String get emberUpdaterTheDownloadedUpdateDid =>
      'به‌روزرسانی دانلودشده با چکسامی که فید برای آن منتشر کرده بود تطابق نکرد، پس دور انداخته شد. دوباره تلاش کنید.';

  @override
  String get emberUpdaterTheDownloadedUpdateWas =>
      'به‌روزرسانی دانلودشده با کلید انتشار این برنامه امضا نشده بود، پس دور انداخته شد. از نسخه‌های این برنامه نیامده بود.';

  @override
  String get emberUpdaterTheDownloadWasInterrupted =>
      'دانلود قطع شد. اتصال را بررسی کنید و دوباره تلاش کنید — بخش گرفته‌شده نگه داشته می‌شود و دانلود آن را ازسر می‌گیرد.';

  @override
  String get emberUpdaterTheDownloadStalledAnd =>
      'دانلود گیر کرد و متوقف شد. بخش گرفته‌شده نگه داشته می‌شود و دانلود آن را ازسر می‌گیرد.';

  @override
  String get emberUpdaterTheDownloadFailedThe =>
      'دانلود ناموفق بود. بخش گرفته‌شده نگه داشته می‌شود و دانلود آن را ازسر می‌گیرد.';

  @override
  String get emberUpdaterTheDownloadedFileNo =>
      'فایل دانلودشده دیگر با چکسامی که فید برای آن منتشر کرده بود تطابق نمی‌کند، پس به‌جای نصب دور انداخته شد. دوباره دانلودش کنید.';

  @override
  String get emberUpdaterAndroidCouldNotOpen =>
      'اندروید نتوانست نصب‌کننده را باز کند. فایل دانلودشده نگه داشته می‌شود — دوباره تلاش کنید.';

  @override
  String get emberEmergencyTryAV2rayConfig => 'یک پیکربندی V2Ray را امتحان کن';

  @override
  String get emberSmartGroupsPageProtocolIs => 'پروتکل هست';

  @override
  String get emberSmartGroupsPageNameContains => 'نام شامل است';

  @override
  String get emberSmartGroupsPageServerContains => 'سرور شامل است';

  @override
  String get emberSmartGroupsPageSubscriptionNameContains =>
      'نام اشتراک شامل است';

  @override
  String get emberSmartGroupsPageLatencyAtMostMs => 'تأخیر حداکثر (میلی‌ثانیه)';

  @override
  String get emberAutomationVerdictPresent => 'حاضر';

  @override
  String get emberAutomationVerdictAbsent => 'غایب';

  @override
  String get emberAutomationVerdictDifferent => 'متفاوت';

  @override
  String get emberDpiLabPageIntroShort =>
      'در یک شبکه فیلترشده، شکل دست‌دهی TLS تعیین می‌کند که یک پیکربندی وصل شود یا نه. آزمایشگاه راهبردهای انتخاب‌شده‌تان را با کاوش‌های سریع می‌آزماید؛ فقط بررسی واقعی یکی را تأیید می‌کند.';

  @override
  String get emberDpiLabPageIntroFull =>
      'در یک شبکه فیلترشده، شکل دست‌دهی TLS یک پیکربندی می‌تواند تعیین کند که وصل شود یا نه. آزمایشگاه راهبردهایی را که انتخاب می‌کنید با کاوش‌های سریع روی همین شبکه می‌آزماید — هیچ‌یک از انتخاب‌شده‌ها رد نمی‌شوند، حتی پس از آنکه یکی کار کرد — و یک راهبرد فقط با بررسی واقعی تأیید می‌شود: بار شدن YouTube از طریق تونل. هر کدام که پاسخ داد می‌تواند برای این شبکه به خاطر سپرده شود. بدون TLS، فقط Stock، نویز TCP و حالت‌های سطح بایتی موتور Zapret کاربرد دارند.';

  @override
  String get emberDpiLabPageSeeDiagnostics => 'به عیب‌یابی مراجعه کنید';

  @override
  String emberDpiLabPageWithExit(String country) {
    return ' با خروجی $country';
  }

  @override
  String emberDpiLabPageCandidateLine(
    String label,
    String ms,
    String profile,
    String age,
  ) {
    return '$label · $ms میلی‌ثانیه · از طریق $profile · $age';
  }

  @override
  String emberDpiLabPageUpdatedSuffix(String age) {
    return ' · به‌روزرسانی $age';
  }

  @override
  String emberDpiLabPageExitSuffix(String country) {
    return ' · خروجی $country';
  }

  @override
  String emberSenpaiPageFailedRealCheckSuffix(String count) {
    return '، $count در بررسی واقعی رد شدند';
  }

  @override
  String emberSenpaiPageUncheckedSuffix(String count) {
    return '، $count قابل بررسی نبودند';
  }

  @override
  String get emberSenpaiPageResumableSuffix => ' · قابل ادامه';

  @override
  String get emberSenpaiPageStoppedByYouSuffix => ' · توسط شما متوقف شد';

  @override
  String emberSenpaiPageColoSuffix(String colo) {
    return ' · $colo';
  }

  @override
  String emberSenpaiPageSpeedSuffix(String mbps) {
    return ' · $mbps مگابیت‌برثانیه';
  }

  @override
  String get emberSenpaiPageSpeedFailedSuffix => ' · سرعت ناموفق';

  @override
  String emberSenpaiPageRowLine(String ms, String colo, String speed) {
    return '$ms میلی‌ثانیه$colo$speed';
  }

  @override
  String emberCfScannerPageProbedLine(String done, String total, String found) {
    return '$done/$total کاوش شد · $found پاسخ‌گو';
  }

  @override
  String get emberAccountsAccountLabel => 'حساب';

  @override
  String get emberAccountsManageLabel => 'مدیریت';

  @override
  String get emberAccountsStatusLabel => 'وضعیت';

  @override
  String get emberAccountsRemainingLabel => 'باقی‌مانده';

  @override
  String emberAccountsResetsSuffix(String date) {
    return ' · بازنشانی $date';
  }

  @override
  String emberAccountsExpiresSuffix(String date) {
    return ' · انقضا $date';
  }

  @override
  String emberAetherPagesLocalProxySocks(String port) {
    return 'پروکسی محلی  SOCKS 127.0.0.1:$port';
  }

  @override
  String emberAetherPagesPinnedEndpointSuffix(String peer) {
    return '؛ یک پایانه پین‌شده ($peer) اسکن را دور می‌زند';
  }

  @override
  String get emberAssistantPageNotMeasured => 'اندازه‌گیری نشده';

  @override
  String get emberAssistantPageActiveSuffix => ' (فعال)';

  @override
  String emberBatteryReportAboutPlusPerHour(String value) {
    return ' · حدود +$value٪ در ساعت';
  }

  @override
  String emberBatteryReportAboutPerHour(String value) {
    return ' · حدود $value٪ در ساعت';
  }

  @override
  String get emberOlcrtcSettingsPageDnsHint =>
      'مثلاً 8.8.8.8:53 — توسط خود کلاینت استفاده می‌شود';

  @override
  String emberPairingSkippedSuffix(String count) {
    return ' ($count رد شد)';
  }

  @override
  String emberPairingSectionsNotApplied(String sections) {
    return ' این بخش‌ها اعمال نشدند: $sections.';
  }

  @override
  String get emberChainBuilderPageConfigGone => '(پیکربندی حذف شده)';

  @override
  String get emberDnsttSettingsPageDelegatedHint =>
      'مثلاً t.example.com (به سرور شما واگذار شده)';

  @override
  String get emberAboutPageGithub => 'GitHub';

  @override
  String emberAboutPageText(String value) {
    return '$value';
  }

  @override
  String emberAccountsPageText(String position) {
    return '$position';
  }

  @override
  String emberAppText(String needsAttention) {
    return '$needsAttention';
  }

  @override
  String get emberBrowserSigninPageSignInWithMozilla => 'ورود با Mozilla';

  @override
  String get emberBrowserSigninPageTheSignInPage =>
      'صفحه ورود بار نشد. اتصال را بررسی کنید و دوباره تلاش کنید.';

  @override
  String emberBypassAppsPageNoAppsMatch(String q) {
    return 'هیچ برنامه‌ای با «$q» هم‌خوان نیست.';
  }

  @override
  String get emberBypassAppsPageTheInstalledAppsCould =>
      'برنامه‌های نصب‌شده بار نشدند.';

  @override
  String emberConnectionsViewDownUp(String formatBytes, String formatBytes2) {
    return 'دریافت $formatBytes · ارسال $formatBytes2';
  }

  @override
  String emberConnectionsViewS(String inSeconds) {
    return '$inSecondsثانیه';
  }

  @override
  String emberConnectionsViewText(String formatTime, String value) {
    return '$formatTime:$value';
  }

  @override
  String emberConnectionsViewText2(String inHours, String two, String two2) {
    return '$inHours:$two:$two2';
  }

  @override
  String emberConnectionsViewText3(String inMinutes, String two) {
    return '$inMinutes:$two';
  }

  @override
  String emberFormatB(String bytes) {
    return '$bytes بایت';
  }

  @override
  String emberFormatDownUp(String fmtBytes, String fmtBytes2) {
    return 'دریافت $fmtBytes · ارسال $fmtBytes2';
  }

  @override
  String emberFormatS(String fmtBytes) {
    return '$fmtBytes/ثانیه';
  }

  @override
  String emberFormatS2(String value) {
    return '$value/ثانیه';
  }

  @override
  String emberFormatText(String day, String value) {
    return '$day $value';
  }

  @override
  String emberFormatText2(String two, String two2) {
    return '$two:$two2';
  }

  @override
  String emberFormatText3(String two, String two2, String two3) {
    return '$two:$two2:$two3';
  }

  @override
  String emberFormatText4(String value, String formatTime) {
    return '$value $formatTime';
  }

  @override
  String emberFormatText5(String value, String value2) {
    return '$value $value2';
  }

  @override
  String emberFormatText6(String value, String value2) {
    return '$value:$value2';
  }

  @override
  String emberFormatText7(
    String year,
    String month,
    String day,
    String formatTime,
  ) {
    return '$year/$month/$day $formatTime';
  }

  @override
  String get emberLogsPageClearTheLogLines =>
      'خط‌های گزارش نمایش‌داده‌شده پاک شوند؟';

  @override
  String get emberLogsPageDejavuSansMono => 'DejaVu Sans Mono';

  @override
  String get emberLogsPageNoLinesMatchThe => 'هیچ خطی با فیلتر هم‌خوان نیست.';

  @override
  String emberLogsPageText(String formatTime, String value) {
    return '$formatTime:$value  ';
  }

  @override
  String emberLogsPageText2(String time, String value, String message) {
    return '$time $value $message';
  }

  @override
  String emberLogsPageText3(String value) {
    return '$value  ';
  }

  @override
  String emberOverviewPageText2(String modeProxyOnly, String ltr) {
    return '$modeProxyOnly $ltr';
  }

  @override
  String emberOverviewPageText3(String proxyServiceActive, String listen) {
    return '$proxyServiceActive · $listen';
  }

  @override
  String emberOverviewPageText4(String publicIp, String ltr) {
    return '$publicIp $ltr';
  }

  @override
  String emberOverviewPageText5(String realDelay, String testConnection) {
    return '$realDelay · $testConnection';
  }

  @override
  String emberOverviewPageText6(String value) {
    return '$value٪';
  }

  @override
  String get emberProfileCountryHongKong => 'هنگ‌کنگ';

  @override
  String get emberProfileCountryNewZealand => 'نیوزیلند';

  @override
  String get emberProfileCountrySaudiArabia => 'عربستان سعودی';

  @override
  String get emberProfileCountrySouthAfrica => 'آفریقای جنوبی';

  @override
  String get emberProfileCountrySouthKorea => 'کره جنوبی';

  @override
  String get emberProfileCountrySriLanka => 'سری‌لانکا';

  @override
  String get emberProfileCountryUnitedKingdom => 'بریتانیا';

  @override
  String get emberProfileCountryUnitedStates => 'ایالات متحده';

  @override
  String emberQuickPresetsNoConfigYetRun(String what) {
    return 'هنوز هیچ پیکربندی $what نیست — ابتدا «آزمون همه» را اجرا کنید';
  }

  @override
  String get emberQuickPresetsNoPeerOfThat =>
      'هیچ همتای آن پیکربندی ترافیکی حمل نکرد.';

  @override
  String get emberQuickPresetsOneTapNoList => 'یک لمس، بدون جست‌وجو در فهرست.';

  @override
  String get emberQuickPresetsQuickConnect => 'اتصال سریع';

  @override
  String get emberQuickPresetsThatConfigCouldNot =>
      'آن پیکربندی شروع نشد — امتحان کردن دیگری امن است.';

  @override
  String emberSandboxTestSheet3Probes(String latDigits) {
    return '$latDigits/3 کاوش';
  }

  @override
  String get emberSandboxTestSheetConnectionHold => 'نگه‌داشتن اتصال';

  @override
  String emberSandboxTestSheetMs(String latDigits) {
    return '$latDigits میلی‌ثانیه';
  }

  @override
  String emberSandboxTestSheetMs2(String ms, String ms2, String ms3) {
    return '$ms · $ms2 · $ms3 میلی‌ثانیه';
  }

  @override
  String get emberServiceCheckSheetIsolatedTestTheLive =>
      'آزمون جداگانه — تونل فعال دست‌نخورده می‌ماند.';

  @override
  String emberServiceCheckSheetMs(String latDigits, String latDigits2) {
    return '$latDigits میلی‌ثانیه · $latDigits2';
  }

  @override
  String get emberServiceCheckSheetNoAnswer => 'بدون پاسخ';

  @override
  String get emberServiceCheckSheetNoServicesWereChecked =>
      'هیچ سرویسی بررسی نشد.';

  @override
  String get emberServiceCheckSheetServicesThroughThisNode =>
      'سرویس‌ها از طریق این گره';

  @override
  String get emberSettingsPageHidePassword => 'پنهان کردن گذرواژه';

  @override
  String get emberSettingsPageShowPassword => 'نمایش گذرواژه';

  @override
  String emberSettingsPageText(String value) {
    return '+$value';
  }

  @override
  String emberSettingsPageText2(String dnsAnswer, String error) {
    return '$dnsAnswer $error';
  }

  @override
  String emberSettingsPageText3(String dnsAnswer, String ltr) {
    return '$dnsAnswer $ltr';
  }

  @override
  String emberSettingsPageText4(String dnsNetworkAnswer, String ltr) {
    return '$dnsNetworkAnswer $ltr';
  }

  @override
  String emberSettingsPageText5(String portOf) {
    return '$portOf';
  }

  @override
  String emberSettingsPageText6(String resolved) {
    return '→ $resolved';
  }

  @override
  String get emberSettingsPageTheSettingsCouldNot => 'تنظیمات بار نشدند.';

  @override
  String emberSigninDialogEmberSignInFailed(String message) {
    return 'ورود Ember ناموفق بود: $message';
  }

  @override
  String get emberSigninDialogFinishTheSignIn =>
      'ورود را در صفحه Mozilla در پنجره مرورگر کامل کنید.';

  @override
  String get emberSigninDialogMozillaSPageAsks =>
      'صفحه Mozilla همه‌چیز را می‌خواهد، از جمله هر کد امنیتی — اینجا چیزی تایپ نمی‌شود.';

  @override
  String get emberSigninDialogOpenTheSignIn => 'باز کردن صفحه ورود';

  @override
  String get emberSigninDialogOrWithYourPassword => 'یا با گذرواژه‌تان';

  @override
  String get emberSigninDialogSignInWithBrowser => 'ورود با مرورگر';

  @override
  String get emberSigninDialogSignInWithBrowser2 => 'در عوض ورود با مرورگر';

  @override
  String emberWorldMapText(String text, String value) {
    return '$text|$value';
  }

  @override
  String get emberSettingsPage1234 => '1.2.3.4  10.0.0.0/8';

  @override
  String get emberWidgetsAzRbaycanDili => 'Azərbaycan dili';

  @override
  String get emberWidgetsBahasaIndonesia => 'Bahasa Indonesia';

  @override
  String get emberSettingsPageCloudflareDnsOverTls =>
      'Cloudflare (DNS روی TLS)';

  @override
  String get emberQuickPresetsNoConfigIsSelected =>
      'هیچ پیکربندی‌ای انتخاب نشده است.';

  @override
  String get emberWidgetsPortuguSBrasil => 'Português (Brasil)';

  @override
  String get emberQuickPresetsThatConfigCannotRun =>
      'آن پیکربندی روی این بیلد اجرا نمی‌شود.';

  @override
  String get emberQuickPresetsThatConfigNeedsThe =>
      'آن پیکربندی به دروازه شبکه نیاز دارد و این شبکه هیچ دروازه‌ای ندارد.';

  @override
  String get emberWidgetsTiNgViT => 'Tiếng Việt';

  @override
  String emberOverviewPageText(String ip, String port) {
    return '$ip:$port';
  }

  @override
  String get emberProfileCountryText => 'آفریقای جنوبی';

  @override
  String get emberLabelRunning => 'در حال اجرا';

  @override
  String get emberLabelUnverified => 'تأییدنشده';

  @override
  String get emberLabelConfig => 'پیکربندی';

  @override
  String get emberLabelNode => 'گره';

  @override
  String get emberLabelExit => 'خروجی';

  @override
  String get emberLabelSort => 'مرتب‌سازی';

  @override
  String get emberLabelTesting => 'در حال آزمون';

  @override
  String get emberLabelOrder => 'ترتیب';

  @override
  String get emberLabelTriggers => 'محرک‌ها';

  @override
  String get emberLabelAutoConnect => 'اتصال خودکار';

  @override
  String get emberLabelStop => 'توقف';

  @override
  String get emberLabelStopping => 'در حال توقف…';

  @override
  String get emberLabelBack => 'بازگشت';

  @override
  String get emberLabelRemember => 'به خاطر سپردن';

  @override
  String get emberLabelWorks => 'کار می‌کند';

  @override
  String get emberLabelEffective => 'مؤثر';

  @override
  String get emberLabelOriginal => 'اصلی';

  @override
  String get emberLabelExpired => 'منقضی‌شده';

  @override
  String get emberLabelAssistant => 'دستیار';

  @override
  String get emberLabelEndpoint => 'پایانه';

  @override
  String get emberLabelPrepare => 'آماده‌سازی';

  @override
  String get emberLabelAutoReconnect => 'اتصال دوباره خودکار';

  @override
  String get emberLabelUsername => 'نام کاربری';

  @override
  String get emberLabelStable => 'پایدار';

  @override
  String get emberLabelBeta => 'بتا';

  @override
  String get emberLabelQuarantine => 'قرنطینه';

  @override
  String get emberLabelPull => 'کشیدن';

  @override
  String get emberLabelKeep => 'نگه داشتن';

  @override
  String get emberLabelTested => 'آزموده‌شده';

  @override
  String get emberLabelQuarantined => 'قرنطینه‌شده';

  @override
  String get emberLabelStopped => 'متوقف شد.';

  @override
  String get emberLabelSmart => 'هوشمند';

  @override
  String get emberLabelPrivate => 'خصوصی';

  @override
  String get emberLabelCall => 'تماس';

  @override
  String get emberLabelProvider => 'ارائه‌دهنده';

  @override
  String get emberLabelRoom => 'اتاق';

  @override
  String get emberLabelClient => 'کلاینت';

  @override
  String get emberLabelResolver => 'حل‌کننده';

  @override
  String get emberLabelReEnter => 'ورود دوباره';

  @override
  String get emberLabelReplace => 'جایگزینی';

  @override
  String get emberLabelPrevious => 'قبلی';

  @override
  String get emberLabelNext => 'بعدی';

  @override
  String get emberLabelKeepAlive => 'زنده نگه داشتن';

  @override
  String get emberLabelDiagnostics => 'عیب‌یابی';

  @override
  String get emberLabelDelay => 'تأخیر';

  @override
  String get emberLabelUpload => 'ارسال';

  @override
  String get emberLabelFlow => 'جریان';

  @override
  String get emberLabelHost => 'میزبان';

  @override
  String get emberLabelFingerprint => 'اثر انگشت';

  @override
  String get emberLabelUser => 'کاربر';

  @override
  String get emberLabelObfs => 'مبهم‌سازی';

  @override
  String get emberLabelAntiFilter => 'ضد فیلتر';

  @override
  String get emberLabelConditions => 'شرایط';

  @override
  String get emberLabelWorkers => 'کارگرها';

  @override
  String get emberLabelResume => 'ادامه';

  @override
  String get emberLabelReachable => 'در دسترس';

  @override
  String get emberLabelMilliseconds => 'میلی‌ثانیه';

  @override
  String get emberLabelLabel => 'برچسب';

  @override
  String get emberLabelWarning => 'هشدار';

  @override
  String get emberLabelDebug => 'اشکال‌زدایی';

  @override
  String get emberLabelEndpoints => 'پایانه‌ها';

  @override
  String get emberLabelBoth => 'هر دو';

  @override
  String get emberLabelDefault => 'پیش‌فرض';

  @override
  String get emberLabelFirewall => 'دیوار آتش';

  @override
  String get emberLabelAggressive => 'تهاجمی';

  @override
  String get emberLabelBalanced => 'متعادل';

  @override
  String get emberLabelThorough => 'کامل';

  @override
  String get emberLabelStealth => 'پنهان';

  @override
  String get emberLabelIronclad => 'آهنین';

  @override
  String get emberLabelTurbo => 'توربو';

  @override
  String get emberLabelPrivacy => 'حریم خصوصی';

  @override
  String get emberLabelIdentity => 'هویت';

  @override
  String get emberLabelObfuscation => 'مبهم‌سازی';

  @override
  String get emberLabelPerformance => 'کارایی';

  @override
  String get emberLabelRandom => 'تصادفی';

  @override
  String get emberLabelDual => 'دوگانه';

  @override
  String get emberLabelReset => 'بازنشانی';

  @override
  String get emberLabelReload => 'بارگذاری دوباره';

  @override
  String get emberLabelRefresh => 'تازه‌سازی';

  @override
  String get emberLabelSubscription => 'اشتراک';

  @override
  String get emberLabelPinned => 'سنجاق‌شده';

  @override
  String get emberLabelPanel => 'پنل';

  @override
  String get emberLabelReconnect => 'اتصال دوباره';

  @override
  String get emberLabelRotate => 'چرخش';

  @override
  String get emberLabelSaving => 'در حال ذخیره…';

  @override
  String get emberLabelAuto => 'خودکار';

  @override
  String get emberLabelRoute => 'مسیر';

  @override
  String get emberLabelNumber => 'عدد';

  @override
  String get emberLabelOn => 'روشن';

  @override
  String get emberLabelApply => 'اعمال';

  @override
  String get emberDailyReportProblemConnectFailure => 'خطای اتصال';

  @override
  String get emberDailyReportProblemProofUnverified => 'پذیرش بدون اثبات';

  @override
  String get emberDailyReportProblemDnsFailure => 'خطای وضوح‌یابی DNS';

  @override
  String get emberDailyReportProblemHandshakeTimeout => 'پایان مهلت دست‌دهی';

  @override
  String get emberDailyReportProblemCoreStartFailure => 'خطای راه‌اندازی هسته';

  @override
  String get emberDailyReportProblemPreviousSessionCrash =>
      'نشست قبلی به‌طور ناگهانی پایان یافت';

  @override
  String get emberDailyReportProblemImportRejection => 'واردکردن رد شد';

  @override
  String get emberDailyReportProblemSidecarFailure => 'خطای راه‌اندازی سایدکار';

  @override
  String get emberDailyReportProblemRegionhopLockout => 'قفل‌شدن پنل RegionHop';

  @override
  String get emberDailyReportProblemLeakWarning => 'نشت احتمالی ترافیک';

  @override
  String get emberFilteringProbeUdpTraffic => 'ترافیک UDP';

  @override
  String get emberFilteringProbeDnsAnswers => 'پاسخ‌های DNS';

  @override
  String emberFilteringProbeSniName(String host) {
    return 'SNI: $host';
  }

  @override
  String emberFilteringProbeUdpOk(String ms) {
    return 'یک پرس‌وجوی DNS به 8.8.8.8 روی UDP در $ms میلی‌ثانیه پاسخ گرفت.';
  }

  @override
  String get emberFilteringProbeUdpBlocked =>
      'به پرس‌وجوی DNS روی UDP پاسخی نرسید — UDP در این شبکه پالایش یا حذف می‌شود، پس تونل‌های مبتنی بر UDP اینجا به مشکل می‌خورند.';

  @override
  String get emberFilteringProbeDnsInconclusive =>
      'یکی از دو جست‌وجو شکست خورد، پس پاسخ‌ها در این شبکه قابل مقایسه نیستند.';

  @override
  String get emberFilteringProbeDnsOk =>
      'ریزولور سیستم و یک ریزولور پاک DoH دربارهٔ www.google.com هم‌نظرند.';

  @override
  String emberFilteringProbeDnsDifferent(String addresses) {
    return 'ریزولور سیستم به www.google.com با نشانی‌هایی پاسخ می‌دهد که یک ریزولور پاک هرگز برنمی‌گرداند ($addresses) — DNS اینجا رهگیری یا مسموم می‌شود.';
  }

  @override
  String emberFilteringProbeSniOk(String host, String ms) {
    return 'دست‌دهی TLS با نام $host در $ms میلی‌ثانیه کامل شد.';
  }

  @override
  String emberFilteringProbeSniBlocked(String host) {
    return 'دست‌دهی TLS با نام $host شکست خورد — خود نام احتمالاً در این شبکه پالایش می‌شود.';
  }

  @override
  String get emberFilteringProbeIpv6Present =>
      'این دستگاه در این شبکه یک نشانی IPv6 قابل مسیریابی دارد.';

  @override
  String get emberFilteringProbeIpv6Absent =>
      'در این شبکه نشانی IPv6 قابل مسیریابی نیست — فقط IPv4، همان که تونل‌ها فرض می‌کنند.';

  @override
  String get emberAutomationVerdictInconclusive => 'بی‌نتیجه';

  @override
  String get emberWireguardUncoveredIpv6OnlyNote =>
      'پروفایل فقط IPv6 — ترافیک IPv4 بیرون تونل می‌ماند و نشانی IP فعلی شما را نگه می‌دارد.';

  @override
  String get emberWireguardUncoveredIpv4OnlyNote =>
      'پروفایل فقط IPv4 — ترافیک IPv6 بیرون تونل می‌ماند و نشانی IP فعلی شما را نگه می‌دارد.';

  @override
  String get emberWireguardUncoveredIpv6OnlyChip =>
      'فقط IPv6 — IPv4 بیرون می‌ماند';

  @override
  String get emberWireguardUncoveredIpv4OnlyChip =>
      'فقط IPv4 — IPv6 بیرون می‌ماند';

  @override
  String get emberRegionhopConnecting => 'در حال اتصال';

  @override
  String get emberRegionhopFailed => 'ناموفق';

  @override
  String get emberRegionhopStopped => 'متوقف';

  @override
  String get emberRegionhopErrorUnreachable =>
      'پنل در دسترس نیست — سرور و نشانی پنل را بررسی کنید.';

  @override
  String get emberRegionhopErrorNotFound =>
      'پنل در این نشانی پیدا نشد — نشانی کامل پنل، شامل مسیرش، را بچسبانید.';

  @override
  String get emberRegionhopErrorLoginFailed =>
      'ورود به پنل شکست خورد — گذرواژه را بررسی کنید.';

  @override
  String get emberRegionhopErrorLockout =>
      'ورودهای ناموفق زیاد بود — پنل برای 5 دقیقه قفل می‌شود. صبر کنید، سپس یک بار امتحان کنید.';

  @override
  String get emberRegionhopErrorBadResponse =>
      'پنل به‌شکل غیرمنتظره‌ای پاسخ داد.';

  @override
  String get emberRegionhopBlockNoBridge =>
      'پل برای این مکان تنظیم نشده است — خط اعتبارنامه‌اش را بچسبانید.';

  @override
  String get emberRegionhopBlockPortMismatch =>
      'اعتبارنامهٔ پل با پورت پنل برای این مکان تطابق ندارد — خط آخرین تنظیم را بچسبانید.';

  @override
  String get emberRegionhopBlockConnecting => 'تونل هنوز در حال اتصال است…';

  @override
  String get emberRegionhopBlockFailed =>
      'تونل شکست خورد — برای تلاش دوباره آن را شروع کنید.';

  @override
  String get emberRegionhopBlockStopped =>
      'تونل متوقف است — ابتدا آن را شروع کنید.';

  @override
  String emberRegionhopRelayLineShape(String line) {
    return 'خط $line: انتظار «name port user password» می‌رفت.';
  }

  @override
  String emberRegionhopRelayLinePort(String line, String value) {
    return 'خط $line: «$value» یک پورت نیست.';
  }

  @override
  String emberRegionhopRelayLineDuplicate(String line, String name) {
    return 'خط $line: ورودی دومی برای «$name» — ورودی اول برنده است؛ تکراری را حذف کنید.';
  }

  @override
  String get warpCountryTitle => 'کشور وارپ';

  @override
  String get warpCountryAuto => 'خودکار (نزدیک‌ترین)';

  @override
  String get warpCountryFastest => 'سریع‌ترین اندازه‌گیری‌شده';

  @override
  String get warpCountryPinging => 'در حال پینگ…';

  @override
  String get warpCountryNotMeasured => 'اندازه‌گیری نشده';

  @override
  String get warpCountryDead => 'از کار افتاده';

  @override
  String get warpCountryNoIpv6 =>
      'این شبکه مسیر IPv6 ندارد، پس خروجی‌های NAT64 وارپ اینجا قابل اندازه‌گیری یا استفاده نیستند.';

  @override
  String get warpCountryExit => 'خروجی';

  @override
  String get warpCountryCustomGateway => 'درگاه سفارشی';

  @override
  String get warpCountrySelected => 'انتخاب‌شده';

  @override
  String get cloudflareTitle => 'کلادفلر';

  @override
  String get cloudflareAccounts => 'حساب‌ها';

  @override
  String get cloudflareNoAccount => 'هنوز حسابی اضافه نشده است.';

  @override
  String get cloudflareAddAccount => 'افزودن حساب';

  @override
  String get cloudflareEmail => 'ایمیل';

  @override
  String get cloudflareApiToken => 'توکن API';

  @override
  String get cloudflareAddAccountHint =>
      'توکن API یا کلید سراسری حساب کلادفلر خود را وارد کنید. توکن به‌صورت رمزنگاری‌شده ذخیره می‌شود و هرگز نمایش داده نمی‌شود.';

  @override
  String get cloudflareScheme => 'روش احراز هویت';

  @override
  String get cloudflareUnknown => 'نامشخص';

  @override
  String get cloudflareVerified => 'تأییدشده';

  @override
  String get cloudflareUnverified => 'تأییدنشده';

  @override
  String get cloudflareRelayTitle => 'ریلی هویت وارپ';

  @override
  String get cloudflareRelayNotDeployed => 'ریلی هنوز مستقر نشده است.';

  @override
  String get cloudflareVersion => 'نسخه';

  @override
  String get cloudflareDeployRelay => 'استقرار ریلی';

  @override
  String get cloudflareDeployers => 'استقراردهنده‌ها';

  @override
  String get cloudflareNeedAccount => 'برای استقرار، ابتدا یک حساب اضافه کنید.';

  @override
  String get cloudflareUsage => 'مصرف';

  @override
  String get cloudflareNoUsage => 'مصرفی در ۷ روز گذشته ثبت نشده است.';

  @override
  String get cloudflareUpdateAvailable => 'به‌روزرسانی موجود است';

  @override
  String get cloudGroupReceivedConfigs => 'کانفیگ‌های دریافتی';

  @override
  String cloudGroupShowAll(int count) {
    return 'همه ($count)';
  }

  @override
  String get cloudGroupShowLess => 'کمتر';

  @override
  String get cloudGroupFooter =>
      'هر گروه را باز کنید تا به V2Ray بفرستید، با آی‌پی تمیز ترکیب کنید یا حذفش کنید. عدد کنار هر ردیف، تعداد کانفیگ‌های آن گروه است.';

  @override
  String get cloudGroupConfigs => 'کانفیگ‌ها';

  @override
  String get cloudGroupSpeedBoost => 'افزایش سرعت';

  @override
  String get cloudGroupCombine => 'ترکیب با آی‌پی ثابت';

  @override
  String get cloudGroupCombineSubtitle =>
      'پیدا کردن آی‌پی تمیز و سوار کردن این کانفیگ‌ها رویش';

  @override
  String get cloudGroupCombineFooter =>
      'این کانفیگ‌ها از هر آدرسی که کلادفلر همان لحظه بدهد بیرون می‌روند. ترکیب یعنی اول آی‌پی‌های تمیز را پیدا کنیم و بعد همین کانفیگ‌ها را روی آن‌ها سوار کنیم — معمولاً چند برابر سریع‌تر. دستیار قدم‌به‌قدم همراهتان می‌آید و خودش ترکیب و تست و انتقال را انجام می‌دهد.';

  @override
  String get cloudGroupConnectionPage => 'صفحهٔ اتصال';

  @override
  String cloudGroupMoveToV2Ray(int count) {
    return 'انتقال $count کانفیگ به صفحهٔ اتصال';
  }

  @override
  String get cloudGroupAllOnConnectionPage => 'همه در صفحهٔ اتصال هستند';

  @override
  String cloudGroupSentResult(int sent, int already) {
    return '$sent تا ارسال شد، $already تا از قبل بود';
  }

  @override
  String cloudGroupSentResultBad(int sent, int already, int bad) {
    return '$sent تا ارسال شد، $already تا از قبل بود، $bad تا خوانا نبود';
  }

  @override
  String get cloudGroupCopyAll => 'کپی همه';

  @override
  String get cloudGroupCopied => 'کپی شد';

  @override
  String cloudGroupAndMore(int count) {
    return 'و $count کانفیگ دیگر.';
  }

  @override
  String get cloudGroupDelete => 'حذف این گروه';

  @override
  String get cloudGroupDeleteConfirm => 'مطمئنید؟ برای حذف دوباره بزنید';

  @override
  String get cloudGroupDeleteFooter =>
      'حذف گروه فقط این فهرست را پاک می‌کند. کانفیگ‌هایی که قبلاً به صفحهٔ اتصال منتقل کرده‌اید سر جایشان می‌مانند.';

  @override
  String get cloudGroupManage => 'مدیریت';

  @override
  String get cfnetDoctorTitle => 'دکتر کلادفلر';

  @override
  String get cfnetDoctorSubtitle => 'پیدا کن خط به کلادفلر دقیقاً کجا می‌شکند.';

  @override
  String get cfnetDiagnosisOnly =>
      'فقط تشخیص — هیچ‌چیز در اینجا اتصالی را تغییر نمی‌دهد. یادگیری استراتژی خاموش می‌ماند.';

  @override
  String get cfnetRunDiagnosis => 'اجرای تشخیص';

  @override
  String get cfnetStop => 'توقف';

  @override
  String get cfnetVerdicts => 'احکام';

  @override
  String get cfnetEvidence => 'شواهد';

  @override
  String get cfnetNoEvidence => 'هنوز سطری از شواهد نیست.';

  @override
  String get cfnetCopyReport => 'کپی گزارش';

  @override
  String get cfnetCopied => 'کپی شد.';

  @override
  String get cfnetNetwork => 'شبکه';

  @override
  String get cfnetStrategiesTitle => 'استراتژی‌های CFNet';

  @override
  String cfnetStrategiesCount(Object count) {
    return '$count استراتژی در کاتالوگ';
  }

  @override
  String get cfnetMethodsSkipped =>
      'روش‌ها در این بیلد سنجیده نمی‌شوند — هیچ اندازه‌گیری با هستهٔ یک‌بارمصرف وصل نیست، پس SKIPPED گزارش می‌شوند.';

  @override
  String get cfnetNoLearned =>
      'هنوز چیزی در این شبکه یاد گرفته نشده — اول یک تشخیص اجرا کنید.';

  @override
  String get emberXraySwitchKeepsTunnelRestartsConnections =>
      'تعویض سرور تونل را فعال نگه می‌دارد، اما اتصال‌های فعلی از نو شروع می‌شوند.';
}
