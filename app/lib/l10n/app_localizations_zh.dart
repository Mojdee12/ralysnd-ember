// ignore: unused_import
import 'package:intl/intl.dart' as intl;

import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for Chinese (`zh`).
class AppLocalizationsZh extends AppLocalizations {
  AppLocalizationsZh([String locale = 'zh']) : super(locale);

  @override
  String get appTitle => 'Ralysnd Ember';

  @override
  String get navOverview => '概览';

  @override
  String get navAccounts => '账户';

  @override
  String get navSettings => '设置';

  @override
  String get stateConnected => '已连接';

  @override
  String get stateConnecting => '正在连接…';

  @override
  String get stateWaiting => '等待中';

  @override
  String get waitingForAccount => '在“账户”页添加 Firefox 账户后即可连接。';

  @override
  String get waitingForEnabledAccount => '所有账户都已关闭。请在“账户”页启用一个。';

  @override
  String get stateError => '错误';

  @override
  String get stateUnknown => '未知';

  @override
  String get restartProxy => '重启代理';

  @override
  String copied(String value) {
    return '已复制 $value';
  }

  @override
  String get activeAccount => '当前账户';

  @override
  String get noActiveAccount => '暂无使用中的账户';

  @override
  String get quotaNotRead => '尚未获取流量信息';

  @override
  String get unlimited => '不限量';

  @override
  String usedOf(String used, String limit) {
    return '已用 $used / $limit';
  }

  @override
  String resets(String date) {
    return '$date 重置';
  }

  @override
  String switchAt(int percent) {
    return '流量用到 $percent% 时切换账户';
  }

  @override
  String get publicIp => '公网 IP';

  @override
  String get testConnection => '测试连接';

  @override
  String get testing => '正在测试…';

  @override
  String get testFailed => '失败';

  @override
  String milliseconds(int value) {
    return '$value ms';
  }

  @override
  String get justNow => '刚刚';

  @override
  String minutesAgo(int n) {
    return '$n 分钟前';
  }

  @override
  String hoursAgo(int n) {
    return '$n 小时前';
  }

  @override
  String daysAgo(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count 天前',
    );
    return '$_temp0';
  }

  @override
  String atTime(String time) {
    return '$time';
  }

  @override
  String durationDays(int d, int h) {
    return '$d 天 $h 小时';
  }

  @override
  String durationHours(int h, int m) {
    return '$h 小时 $m 分';
  }

  @override
  String durationMinutes(int m, int s) {
    return '$m 分 $s 秒';
  }

  @override
  String durationSeconds(int s) {
    return '$s 秒';
  }

  @override
  String accountsGuide(String size) {
    return '每个 Firefox 账户每月有 $size 流量。你可以添加多个账户：一个用完后，应用会自动切换到下一个。';
  }

  @override
  String accountsOrderNote(int percent) {
    return '按此列表顺序使用：每个账户用到 $percent%，最后一个用到流量耗尽。';
  }

  @override
  String get addAccount => '添加账户';

  @override
  String lowQuotaNotice(String left, String size) {
    return '当前账户的流量快用完了（剩余 $left）。再添加一个账户，可再获得 $size。';
  }

  @override
  String get noAccounts => '还没有账户';

  @override
  String get noAccountsHint => '添加 Firefox 账户即可连接。';

  @override
  String get createAccountTitle => '还没有 Firefox 账户？';

  @override
  String get createAccountHint =>
      '可在 accounts.firefox.com 免费注册，然后回到这里点击“添加账户”。';

  @override
  String get moveUp => '上移';

  @override
  String get moveDown => '下移';

  @override
  String get statusActive => '使用中';

  @override
  String get statusReady => '可用';

  @override
  String get statusNeedsSignIn => '需要登录';

  @override
  String get statusReserved => '备用';

  @override
  String get statusUnavailable => '不可用';

  @override
  String statusUnavailableUntil(String date) {
    return '$date 前不可用';
  }

  @override
  String get statusDisabled => '已停用';

  @override
  String get statusEnabled => '已启用';

  @override
  String get useNow => '立即使用';

  @override
  String get signInAgain => '重新登录';

  @override
  String reasonQuotaThreshold(int percent) {
    return '此账户已用掉 $percent% 的流量，已切换到下一个账户。';
  }

  @override
  String get reasonQuotaExhausted => '本月流量已用完；每月重置后会再次使用。';

  @override
  String get reasonSignInRequired => '请重新登录以使用此账户。';

  @override
  String get reasonSignInConfirm => 'Mozilla 要求确认登录：请点“重新登录”（只需验证码）。';

  @override
  String reasonSignInFailed(String detail) {
    return '自动登录失败（$detail）。请重新登录。';
  }

  @override
  String reasonSignInWait(String time) {
    return '上次自动登录后不久就失效了；下次尝试时间为 $time。';
  }

  @override
  String reasonSignInRetry(String detail, String time) {
    return '自动登录未能完成（$detail）；将在 $time 重试。';
  }

  @override
  String get reasonNotEntitled => 'Mozilla 拒绝了此账户；稍后会重试。';

  @override
  String get more => '更多';

  @override
  String get refreshQuota => '刷新流量';

  @override
  String get remove => '删除';

  @override
  String get removeTitle => '删除账户？';

  @override
  String removeBody(String name) {
    return '$name 及其保存的登录信息将从这台电脑上删除。之后可以重新添加。';
  }

  @override
  String get unlimitedQuota => '不限流量';

  @override
  String get signInTitle => '登录';

  @override
  String get signInIntro => '使用 Firefox 账户登录。';

  @override
  String get email => '邮箱';

  @override
  String get emailInvalid => '请输入账户邮箱';

  @override
  String get password => '密码';

  @override
  String get passwordEmpty => '请输入密码';

  @override
  String get show => '显示';

  @override
  String get hide => '隐藏';

  @override
  String get signIn => '登录';

  @override
  String get continueLabel => '继续';

  @override
  String get done => '完成';

  @override
  String get close => '关闭';

  @override
  String get cancel => '取消';

  @override
  String get tryAgain => '重试';

  @override
  String get signingIn => '正在登录…';

  @override
  String get accountReady => '账户已就绪';

  @override
  String get accountReadyHint => '已添加到账户列表末尾。';

  @override
  String get captchaLabel => '图片中的字符';

  @override
  String get codeLabel => '验证码';

  @override
  String get captchaBroken => '无法显示验证码图片。';

  @override
  String stepEmailCode(String email) {
    return 'Mozilla 已向 $email 发送验证码，请在此输入。';
  }

  @override
  String get stepTotp => '请输入身份验证器应用中的验证码。';

  @override
  String stepUnblockCode(String email) {
    return 'Mozilla 检测到此次登录异常，已向 $email 发送解锁码，请在此输入。';
  }

  @override
  String get stepCaptcha => '请输入图片中的字符。';

  @override
  String stepEmailLink(String email) {
    return '请打开 Mozilla 发送到 $email 的确认链接，确认后将自动继续。';
  }

  @override
  String get signInFailed => '未能添加账户。';

  @override
  String get signInCancelled => '登录已取消。';

  @override
  String get signInNoAccount => '此邮箱没有 Firefox 账户。';

  @override
  String get signInNoAccountHint =>
      '请检查邮箱地址，或用它在 Mozilla 网站免费创建一个 Firefox 账户，在邮箱中确认后再在此添加。';

  @override
  String get createAccountButton => '创建 Firefox 账户';

  @override
  String get signInWrongPassword => '密码错误。';

  @override
  String get signInNoPassword =>
      '此账户没有密码：它是通过 Google 或 Apple 登录创建的。请先设置密码，然后在此用该密码登录。';

  @override
  String get setPasswordButton => '设置密码';

  @override
  String get signInTooManyAttempts => '尝试次数过多。请稍候再试。';

  @override
  String get signInUnblockRejected => '解锁码未被接受。请使用 Mozilla 最新邮件中的验证码。';

  @override
  String get signInWrongCode =>
      '验证码错误或已过期。请使用 Mozilla 最新邮件中的验证码；发送新验证码后，旧的即失效。';

  @override
  String get signInWrongTotp => '验证码错误。请输入身份验证器应用当前显示的验证码。';

  @override
  String get signInTooManyCodes => '错误的验证码过多。请重新开始登录。';

  @override
  String get signInTimedOut => '登录耗时过长。请重新开始。';

  @override
  String get signInNetwork => '无法连接 Mozilla。请检查网络后重试。';

  @override
  String get coreConnecting => '正在连接核心…';

  @override
  String get coreLost => '与核心的连接已断开，正在重试…';

  @override
  String get cantReachCore => '无法连接到核心';

  @override
  String get startingCore => '正在启动核心…';

  @override
  String get retry => '重试';

  @override
  String errNoCore(String path) {
    return '在应用旁边找不到核心程序（$path）。';
  }

  @override
  String errCoreExited(String detail) {
    return '核心已停止：$detail';
  }

  @override
  String get errNotAnswering => '核心没有响应。';

  @override
  String get errRefused => '核心拒绝了本应用的连接，它可能属于另一个正在运行的副本。';

  @override
  String get settingsTitle => '设置';

  @override
  String get sectionGeneral => '常规';

  @override
  String get language => '语言';

  @override
  String get languageSystem => '跟随系统';

  @override
  String get theme => '主题';

  @override
  String get themeSystem => '跟随系统';

  @override
  String get themeLight => '浅色';

  @override
  String get themeDark => '深色';

  @override
  String get closeBehavior => '关闭窗口时';

  @override
  String get closeAsk => '每次询问';

  @override
  String get closeTray => '最小化到托盘';

  @override
  String get closeQuit => '退出应用';

  @override
  String get sectionConnection => '连接';

  @override
  String get localProxy => '本地代理';

  @override
  String get systemProxy => '系统代理';

  @override
  String get sectionRouting => '分流';

  @override
  String get routingDirect => '本地网站直连';

  @override
  String get routingDirectHint => '所选国家的网站和 IP 不走 VPN，打开更快，也节省流量。';

  @override
  String get region => '国家';

  @override
  String get regionIr => '伊朗';

  @override
  String get regionCn => '中国';

  @override
  String get regionRu => '俄罗斯';

  @override
  String get regionAf => '阿富汗';

  @override
  String get regionTr => '土耳其';

  @override
  String get regionId => '印度尼西亚';

  @override
  String get regionBr => '巴西';

  @override
  String get regionNone => '无';

  @override
  String get saved => '已保存';

  @override
  String get dataFolder => '数据文件夹';

  @override
  String get openFolder => '打开文件夹';

  @override
  String get unofficialNote => '非官方客户端，与 Mozilla 无关。';

  @override
  String get closeTitle => '关闭窗口？';

  @override
  String get closeBody => '最小化到托盘后 VPN 保持连接；退出则会断开。';

  @override
  String get rememberChoice => '记住我的选择';

  @override
  String get minimizeToTray => '最小化到托盘';

  @override
  String get quit => '退出';

  @override
  String get trayOpen => '打开';

  @override
  String get trayQuit => '退出';

  @override
  String get trayProxyOnly => '仅代理服务';

  @override
  String get traySetSystemProxy => '设置系统代理';

  @override
  String errPortInUse(String port) {
    return '端口 $port 被其他程序占用，应用无法连接到核心。';
  }

  @override
  String proxyPortInUse(String port) {
    return '端口 $port 被其他程序占用，代理无法启动。';
  }

  @override
  String get changePort => '更改端口';

  @override
  String get portDialogTitle => '选择端口';

  @override
  String portDialogBody(String port) {
    return '端口 $port 已被占用。下方已推荐一个空闲端口，你也可以输入其他端口。';
  }

  @override
  String get portChangeBody => '其他应用通过此端口连接。请选择 1024 到 65535 之间的端口。';

  @override
  String get portLabel => '端口';

  @override
  String get portInvalid => '请输入 1024 到 65535 之间的端口';

  @override
  String get portBusy => '此端口也已被占用';

  @override
  String get portInUse => '其他程序正在使用此端口';

  @override
  String get save => '保存';

  @override
  String get proxyPort => '代理端口';

  @override
  String get appPort => '应用端口';

  @override
  String get welcomeTitle => '欢迎';

  @override
  String get welcomeBody => '请选择语言和所在国家。本国网站将直连访问，不走 VPN，速度更快，也节省流量。';

  @override
  String get start => '开始';

  @override
  String routingSuggestTitle(String country) {
    return '$country网站直连？';
  }

  @override
  String routingSuggestBody(String country) {
    return '$country的网站和 IP 将直连访问，不走 VPN。可在“分流”中更改。';
  }

  @override
  String get yes => '是';

  @override
  String get notNow => '暂不';

  @override
  String get navServers => '服务器';

  @override
  String get navLogs => '日志';

  @override
  String get realDelay => '真实延迟';

  @override
  String noticePort(String port) {
    return 'Mozilla 代理不支持端口 $port，只有 80、443、8080 和 8443 端口可以走 VPN。';
  }

  @override
  String get noticeCommand =>
      '有应用使用了 UDP（游戏、语音和视频通话等）。Mozilla 代理仅支持 TCP，因此无法通过。';

  @override
  String noticeTimes(int count, String time) {
    return '$count 次，最近一次 $time';
  }

  @override
  String get dismiss => '忽略';

  @override
  String get modeRecommended => '推荐';

  @override
  String get modeFastest => '最快';

  @override
  String get modeRecommendedHint => '由 Mozilla 为你选择节点。';

  @override
  String get modeFastestHint => '每次连接时自动选择延迟最低的节点。';

  @override
  String get testDelay => '测试真实延迟';

  @override
  String get testingDelay => '正在测试…可能需要一分钟';

  @override
  String get search => '搜索';

  @override
  String get noAnswer => '无响应';

  @override
  String testedAgo(String ago) {
    return '$ago测试';
  }

  @override
  String delaySummary(int answered, int total) {
    return '$answered/$total 个节点有响应';
  }

  @override
  String get noServers => '暂无服务器。核心连接到 Mozilla 后即会显示。';

  @override
  String get levelAll => '全部';

  @override
  String get filter => '筛选';

  @override
  String get follow => '自动滚动';

  @override
  String get clear => '清空';

  @override
  String get copyAll => '复制';

  @override
  String get logsCopied => '日志已复制';

  @override
  String get noLogs => '暂无日志。';

  @override
  String get sectionAccounts => '自动切换账户';

  @override
  String get switchThreshold => '切换阈值';

  @override
  String get switchThresholdHint => '流量用到此比例时，自动切换到下一个账户。';

  @override
  String get sectionDns => 'DNS';

  @override
  String get dnsPreset => 'DNS 服务器';

  @override
  String get dnsSystem => '系统';

  @override
  String get dnsAuto => '自动（Cloudflare、Google、Quad9）';

  @override
  String get dnsCustom => '自定义';

  @override
  String get dnsCustomHint => '每行一个：https://…/dns-query、tls://… 或 IP 地址。';

  @override
  String get dnsFallback => '回退到系统 DNS';

  @override
  String get testDns => '测试 DNS';

  @override
  String get transport => '协议';

  @override
  String get transportH3 => 'HTTP/3 (QUIC)';

  @override
  String get transportH2 => 'HTTP/2 (TCP)';

  @override
  String get directRules => '直连';

  @override
  String get directRulesHint =>
      '此列表中的网站和地址不经过 VPN，直接通过你自己的网络打开。所选国家的规则已在此处：可以添加、修改或删除。选择其他国家会替换为该国的规则。';

  @override
  String get restoreRegionRules => '恢复该国家的默认规则';

  @override
  String get blockRules => '拦截';

  @override
  String get blockRulesHint =>
      '此列表中的网站和地址完全无法打开，无论直连还是通过 VPN：适用于广告或你永远不想访问的网站。';

  @override
  String get rulesTitle => '规则';

  @override
  String get ruleSyntaxTitle => '如何编写规则';

  @override
  String get resolveDomains => 'IP 规则也应用于域名';

  @override
  String get routingLists => 'Geo 文件';

  @override
  String get listSource => '列表来源';

  @override
  String get listSourceCustom => '手动设置';

  @override
  String listsUpdatedAgo(String ago) {
    return '更新于 $ago';
  }

  @override
  String get updateLists => '更新 Geo 文件';

  @override
  String get listsUpdated => 'Geo 文件已更新。';

  @override
  String get testDestination => '测试分流';

  @override
  String get destinationHint => '域名、IP 或网址';

  @override
  String get check => '检查';

  @override
  String get routeDirect => '直连';

  @override
  String get routeProxy => '走 VPN';

  @override
  String get routeBlock => '已拦截';

  @override
  String ruleMatched(String rule) {
    return '规则：$rule';
  }

  @override
  String get portRefusedNote => 'Mozilla 代理不支持此端口。';

  @override
  String get sectionAdvanced => '高级';

  @override
  String get listenAddress => '允许连接的设备';

  @override
  String get listenLocal => '127.0.0.1 · 仅本设备';

  @override
  String get listenAll => '0.0.0.0 · 所有网络（LAN）';

  @override
  String get proxyUsername => '代理用户名';

  @override
  String get proxyPassword => '代理密码';

  @override
  String get proxyLoginHint => '应用连接代理时需填写这些信息。两项都留空则无需验证。';

  @override
  String get loginBothOrNone => '请同时填写两项，或都留空。';

  @override
  String get proxyLogin => '代理认证';

  @override
  String get idleSleep => '空闲后休眠';

  @override
  String get sleepNever => '从不';

  @override
  String sleepMinutes(int count) {
    return '$count 分钟';
  }

  @override
  String get sleepHour => '1 小时';

  @override
  String get showPublicIp => '显示公网 IP';

  @override
  String get speedInNotification => '在通知中显示速度';

  @override
  String get liveTraffic => '实时流量';

  @override
  String get totalTraffic => '总流量';

  @override
  String get verboseLogs => '详细日志';

  @override
  String get verboseLogsWarning =>
      'Detailed logs record every destination you connect to.';

  @override
  String get webDashboard => '网页控制面板';

  @override
  String get webDashboardOpen => '打开';

  @override
  String get webDashboardHint => '高级设置和更多工具';

  @override
  String numberInvalid(int min, int max) {
    return '请输入 $min 到 $max 之间的数字';
  }

  @override
  String get notifySwitchedTitle => '已切换账户';

  @override
  String notifySwitchedBody(String name) {
    return '现在使用 $name。';
  }

  @override
  String get notifySignInTitle => '需要登录';

  @override
  String get notifySignInBody => '有账户需要在“账户”页面重新登录。';

  @override
  String get navAbout => '关于';

  @override
  String get appVersionLabel => '应用版本';

  @override
  String get coreVersionLabel => '核心版本';

  @override
  String get checkUpdates => '检查更新';

  @override
  String get checkingUpdates => '正在检查…';

  @override
  String get upToDate => '已是最新版本。';

  @override
  String updateAvailable(String version) {
    return '新版本 $version 已发布。';
  }

  @override
  String get download => '下载';

  @override
  String updateCheckFailed(String error) {
    return '无法检查更新：$error';
  }

  @override
  String get updateNow => '更新';

  @override
  String updateDownloading(String version) {
    return '正在下载版本 $version…';
  }

  @override
  String updateReady(String version) {
    return '版本 $version 已可安装。';
  }

  @override
  String updateInstalling(String version) {
    return '正在安装版本 $version，应用将关闭并重新打开。';
  }

  @override
  String updateFailed(String version) {
    return '无法更新到版本 $version。';
  }

  @override
  String updateDone(String version) {
    return '已更新到版本 $version。';
  }

  @override
  String updateRolledBack(String version) {
    return '更新到版本 $version 未能完成，应用已恢复到之前的版本。';
  }

  @override
  String get autoUpdate => '自动更新';

  @override
  String get autoUpdateHint => '新版本会在后台下载，并在下次打开应用时安装。';

  @override
  String get repoNotSet => '尚未设置 GitHub 仓库。';

  @override
  String get sourceCode => '源代码';

  @override
  String get tapToConnect => '点击连接';

  @override
  String get tapToDisconnect => '点击断开';

  @override
  String get startOnBoot => '开机启动';

  @override
  String get connectOnStartup => '开机自动连接';

  @override
  String get proxyServiceActive => '代理服务运行中';

  @override
  String get navHome => '首页';

  @override
  String get groupApp => '应用';

  @override
  String get stateOff => '已断开';

  @override
  String get tapToConnectPhone => '点击连接';

  @override
  String get tapToDisconnectPhone => '点击断开';

  @override
  String lanAddress(String address) {
    return '局域网 $address';
  }

  @override
  String get recommendedLocation => '推荐节点';

  @override
  String dataLeftOf(String limit) {
    return '共 $limit';
  }

  @override
  String get homeLocation => '节点';

  @override
  String get connectedTo => '已连接到';

  @override
  String get vpnNotAllowed => 'VPN 需要你的授权。请再次点击按钮并允许。';

  @override
  String get dataUsedTitle => '已用流量';

  @override
  String get bypassApps => '分应用代理';

  @override
  String get connectRetrying => '无法连接。请检查网络。';

  @override
  String get failUnreachable => 'Mozilla 服务器在此网络上被屏蔽。请换一个网络连接试试。';

  @override
  String get failRefused => 'Mozilla 服务器拒绝了连接。请几分钟后再试。';

  @override
  String get failLocationRefused => '这个国家不对你的账户开放。请选择其他国家。';

  @override
  String get useRecommendedLocation => '使用推荐节点';

  @override
  String exitMismatch(String exit, String chosen) {
    return '你选择了$chosen，但你的 IP 在$exit。';
  }

  @override
  String get failSignIn => '此账户的登录已过期。请在“账户”页重新登录。';

  @override
  String get failQuota => '本月流量已用完。请添加另一个账户。';

  @override
  String get failNotEntitled => 'Mozilla 不允许此账户使用 VPN。请添加另一个账户。';

  @override
  String get failRegion => 'Mozilla 不在你所在的国家提供服务。';

  @override
  String get failServer => 'Mozilla 服务暂时出现问题。应用会自动重试。';

  @override
  String get failNoAccount => '没有可用的账户。请打开“账户”页。';

  @override
  String get failTestSite => '已连接服务器，但网站打不开。请换一个国家试试。';

  @override
  String get failOther => '无法连接。请重试。';

  @override
  String get failNoInternet => '无网络连接。请检查 Wi-Fi 或移动数据。';

  @override
  String get waitingForNetwork => '正在等待网络连接…';

  @override
  String proxyStartFailed(String port) {
    return '代理无法在端口 $port 上启动。请选择其他端口。';
  }

  @override
  String get connectionSettings => '连接设置';

  @override
  String get appModeExclude => '绕行所选应用';

  @override
  String get appModeInclude => '仅代理所选应用';

  @override
  String get appModeExcludeHint => '所选应用直连，不走 VPN，例如拒绝境外 IP 的银行应用。';

  @override
  String get appModeIncludeHint => '仅所选应用走 VPN，其他应用直连。';

  @override
  String fromRegionList(String region) {
    return '推荐（$region列表）';
  }

  @override
  String get modeProxy => '代理';

  @override
  String get connectionMode => '连接模式';

  @override
  String get modeProxyHint => '仅对已设置代理的应用生效。';

  @override
  String get modeSystemProxyHint => 'Windows 和大多数应用都走代理。';

  @override
  String get modeSystemProxyHintOther => '浏览器和大多数应用都走代理。';

  @override
  String get suggestedApps => '推荐应用';

  @override
  String get showSystemApps => '显示系统应用';

  @override
  String suggestedAdded(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '已选中 $count 个推荐应用',
      zero: '推荐应用已全部选中',
    );
    return '$_temp0';
  }

  @override
  String get autoSection => '自动';

  @override
  String get locationsSection => '节点';

  @override
  String get dnsSummaryOk => '加密 DNS 工作正常';

  @override
  String dnsSummaryFailed(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count 个域名解析失败',
    );
    return '$_temp0';
  }

  @override
  String dnsVia(String server) {
    return '经由 $server';
  }

  @override
  String dnsSummaryDiffers(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '当前网络的 DNS 对 $count 个域名返回了过滤地址，本应用不会采用这些结果。',
    );
    return '$_temp0';
  }

  @override
  String get dnsAnswer => '结果：';

  @override
  String get dnsNetworkAnswer => '网络 DNS：';

  @override
  String get dnsFiltered => '被过滤';

  @override
  String get rulesSyntaxTitle => '每行一条规则';

  @override
  String get ruleDomain => '该网站及其子域名';

  @override
  String get ruleFull => '仅匹配此域名';

  @override
  String get ruleKeyword => '包含此关键词的域名';

  @override
  String get ruleGeosite => 'Geo 文件中指定标签的网站';

  @override
  String get ruleGeoip => 'Geo 文件中指定国家的 IP';

  @override
  String get ruleIp => '单个 IP 或网段';

  @override
  String get modeVpn => 'VPN';

  @override
  String get modeProxyOnly => '仅代理';

  @override
  String get noNetwork => '无网络连接。请打开 Wi-Fi 或移动数据。';

  @override
  String get blockAds => '拦截广告';

  @override
  String systemProxyTakenBy(String address) {
    return '另一个程序将系统代理改为 $address，流量不再经过 VPN。';
  }

  @override
  String get systemProxyTakenOff => '另一个程序关闭了系统代理，流量不再经过 VPN。';

  @override
  String get setSystemProxyAgain => '重新设置';

  @override
  String get modeTun => 'TUN';

  @override
  String modeTunHint(String os) {
    return '$os 的所有流量都走 VPN。';
  }

  @override
  String get osWindows => 'Windows';

  @override
  String get osLinux => 'Linux';

  @override
  String get osMacos => 'macOS';

  @override
  String get tunInstallWaiting => '正在等待安装 TUN 服务的许可…';

  @override
  String get tunInstallCancelled => 'TUN 模式需要一次管理员权限。未获得权限，模式未更改。';

  @override
  String tunInstallFailed(String error) {
    return '无法安装 TUN 服务：$error';
  }

  @override
  String get tunStarting => '正在开启 TUN 模式…';

  @override
  String get tunFailed => 'TUN 模式未能开启，正在重试…';

  @override
  String get tunLost => 'TUN 模式意外停止，正在重试…';

  @override
  String get tunNotRunning => 'TUN 服务未在运行，正在重试…';

  @override
  String get tunMissing => 'TUN 服务未安装。';

  @override
  String get tunOutdated => 'TUN 服务比此应用旧。请重新安装以使用 TUN 模式。';

  @override
  String get tunAppOutdated => 'TUN 服务比此应用新。请更新应用以使用 TUN 模式。';

  @override
  String get tunBusy => '另一个 Firefox VPN 副本正在使用 TUN 模式。';

  @override
  String get tunInstall => '安装';

  @override
  String get tunInstallAgain => '重新安装';

  @override
  String get trayTunMode => 'TUN 模式（所有应用）';

  @override
  String get removeTunService => '移除 TUN 服务';

  @override
  String get removeTunServiceHint => '移除 TUN 模式使用的系统服务。再次选择 TUN 时会重新安装。';

  @override
  String get tunServiceRemoved => '已移除 TUN 服务。';

  @override
  String get tunInstallPrompt => 'Firefox VPN 想要安装 TUN 模式的服务。';

  @override
  String get tunRemovePrompt => 'Firefox VPN 想要移除 TUN 模式的服务。';

  @override
  String tunRemoveFailed(String error) {
    return '无法移除 TUN 服务：$error';
  }

  @override
  String get sectionTun => 'TUN 设置';

  @override
  String get tunPrograms => '绕过 VPN 的程序';

  @override
  String get tunProgramsHint => '它们直连，不经过 Mozilla。仅适用于不用 VPN 也能正常工作的程序。';

  @override
  String get tunProgramsEmpty => '还没有程序。';

  @override
  String get addProgram => '添加程序';

  @override
  String get programFiles => '程序';

  @override
  String get tunProgramAll => '全部流量';

  @override
  String get tunProgramAllHint => '整个程序直连。';

  @override
  String get tunProgramUdp => '仅 UDP';

  @override
  String get tunProgramUdpHint => '仅其 UDP 直连；其余流量走 VPN。';

  @override
  String get udpNoticeSetting => 'UDP 被拦截时提示';

  @override
  String udpNoticeBody(String program) {
    return '$program 试图拨打电话或在线游戏，但在 TUN 模式下这类流量（UDP）无法经过 VPN。';
  }

  @override
  String get udpNoticeAction => '让它的 UDP 直连';

  @override
  String get dontShowAgain => '不再显示';

  @override
  String udpDirectAdded(String program) {
    return '$program：其 UDP 现在直连。';
  }

  @override
  String get addRunningProgram => '从正在运行的程序中选择';

  @override
  String get addProgramFile => '选择文件…';

  @override
  String get addProgramName => '输入名称…';

  @override
  String get programNameHint =>
      '程序的文件名，例如 steam.exe；* 代表任意文字（steam* 即 Steam 的所有程序）。';

  @override
  String get runningProgramsEmpty => '没有其他正在运行的程序。';

  @override
  String get tabLog => '日志';

  @override
  String get tabConnections => '连接';

  @override
  String get connectionsEmpty => '暂无连接。';

  @override
  String connectionsOpen(int count) {
    return '$count 个打开';
  }

  @override
  String get connTime => '时间';

  @override
  String get connRoute => '规则';

  @override
  String get connDestination => '目标';

  @override
  String get connInbound => '入站';

  @override
  String get connProtocol => '协议';

  @override
  String get connColumns => '列';

  @override
  String get connTraffic => '流量';

  @override
  String get connDuration => '时长';

  @override
  String get connRouteVpn => '代理';

  @override
  String get connRouteDirect => '直连';

  @override
  String get connRouteBlocked => '已拦截';

  @override
  String get connRoutePort => '端口被拒';

  @override
  String get connRouteFailed => '失败';

  @override
  String get accountsTitle => 'My accounts';

  @override
  String get activeBadge => 'Active';

  @override
  String get addByPaste => 'Add from clipboard';

  @override
  String get addByQr => 'Scan QR code';

  @override
  String get addFirefoxAccount => 'Add Firefox account';

  @override
  String get addManual => 'Add manually';

  @override
  String get addSubscription => 'Add subscription';

  @override
  String get addressRequired => 'Enter the server address.';

  @override
  String get allServers => 'All servers';

  @override
  String get allSettings => 'All settings';

  @override
  String get allowInsecure => 'Allow insecure (skip certificate check)';

  @override
  String get autoRotation => 'Auto-rotation';

  @override
  String get backupData => 'Back up V2Ray data';

  @override
  String get blockDomains => 'Blocked domains (direct block list)';

  @override
  String get chooseServer => 'Choose a server';

  @override
  String get chooseServerSub => 'Or let the smart pick find the fastest';

  @override
  String get closeAction => 'Close';

  @override
  String get connectionSection => 'Connection';

  @override
  String get copyLink => 'Copy link';

  @override
  String get coreLogs => 'Core logs';

  @override
  String get customRules => 'Custom routing rules';

  @override
  String daysLeft(String days) {
    return '$days days left';
  }

  @override
  String get delayTest => 'Real delay test';

  @override
  String get deleteProfile => 'Delete config';

  @override
  String get deleteSubscription => 'Delete subscription';

  @override
  String get directDomains => 'Direct domains';

  @override
  String get directIps => 'Direct IPs / CIDR';

  @override
  String get dnsSection => 'DNS';

  @override
  String get doh => 'Encrypted DNS (DoH)';

  @override
  String get dohSub => 'Name lookups go over HTTPS through the tunnel';

  @override
  String get domainStrategy => 'Domain strategy';

  @override
  String get duplicate => 'Duplicate';

  @override
  String get editProfile => 'Edit config';

  @override
  String get enableUdp => 'UDP relay';

  @override
  String get fakeDns => 'FakeDNS';

  @override
  String get fieldAddress => 'Address';

  @override
  String get fieldCongestion => 'Congestion control';

  @override
  String get fieldDownMbps => 'Downlink (Mbps)';

  @override
  String get fieldHeaderType => 'Header type';

  @override
  String get fieldKeepAlive => 'Persistent keep-alive';

  @override
  String get fieldLocalAddress => 'Local address (e.g. 172.16.0.2/32)';

  @override
  String get fieldMethod => 'Encryption method';

  @override
  String get fieldMode => 'Mode';

  @override
  String get fieldName => 'Name';

  @override
  String get fieldNetwork => 'Transport';

  @override
  String get fieldObfsPassword => 'Obfs password';

  @override
  String get fieldPassword => 'Password';

  @override
  String get fieldPath => 'Path';

  @override
  String get fieldPeerPublicKey => 'Peer public key';

  @override
  String get fieldPlugin => 'Plugin';

  @override
  String get fieldPort => 'Port';

  @override
  String get fieldPreSharedKey => 'Pre-shared key (optional)';

  @override
  String get fieldProtocol => 'Protocol';

  @override
  String get fieldPublicKey => 'Public key (pbk)';

  @override
  String get fieldReserved => 'Reserved (e.g. 0,0,0)';

  @override
  String get fieldSecretKey => 'Private key';

  @override
  String get fieldSecurity => 'Security';

  @override
  String get fieldSeed => 'Seed';

  @override
  String get fieldShortId => 'Short ID (sid)';

  @override
  String get fieldUdpRelayMode => 'UDP relay mode';

  @override
  String get fieldUpMbps => 'Uplink (Mbps)';

  @override
  String get filterAll => 'All';

  @override
  String get fragment => 'TLS fragmenting';

  @override
  String get fragmentSub => 'Splits the first TLS packet to slip past filters';

  @override
  String get generalSection => 'General';

  @override
  String get httpPort => 'Local HTTP port';

  @override
  String get importAction => 'Import';

  @override
  String importedCount(int count) {
    return '$count configs added';
  }

  @override
  String get ipv6Route => 'IPv6 route';

  @override
  String get languageRow => 'Language';

  @override
  String get licenseNote =>
      'Open source under GPLv3; based on the Firefox VPN client by armanlife. The Xray engine is Xray-core (MPL-2.0) with a tun2socks bridge.';

  @override
  String get linkCopied => 'Link copied';

  @override
  String get localDns => 'Local DNS (for the VPN interface)';

  @override
  String get looseGroup => 'My configs';

  @override
  String get modeMozilla => 'Mozilla';

  @override
  String get modeV2ray => 'V2Ray';

  @override
  String get msUnit => 'ms';

  @override
  String get mux => 'Mux';

  @override
  String get muxSub => 'Multiplexes connections over one tunnel';

  @override
  String get navSubscriptions => 'Subscriptions';

  @override
  String get noAccountYet => 'No account yet — add one to connect';

  @override
  String get noAccountsYet => 'No accounts yet';

  @override
  String get noProfileSelected => 'Choose a config first';

  @override
  String get noProfilesYet =>
      'No configs yet. Paste links, scan a QR code or add a subscription.';

  @override
  String get noServersFound => 'No servers found';

  @override
  String get noSubscriptionsYet => 'No subscriptions yet';

  @override
  String get noUsageInfo => 'No usage reported by this subscription';

  @override
  String get nothingImported => 'Nothing could be imported';

  @override
  String get optimalChip => 'Optimal';

  @override
  String get pasteHint =>
      'One or more share links (vless, vmess, trojan, ss, wireguard, hysteria2, tuic), a subscription link (https://…), or a whole subscription body.';

  @override
  String get perAppProxy => 'Per-app routing';

  @override
  String get pingLabel => 'Ping';

  @override
  String get manualConfigsGroup => 'Manual configs';

  @override
  String bestPingResult(String name, int ms) {
    return 'Best: $name · $ms ms';
  }

  @override
  String lastPingLabel(String when) {
    return 'Last ping: $when';
  }

  @override
  String get notTestedYet => 'Not tested yet';

  @override
  String tabSummary(int subs, int servers) {
    return '$subs subscriptions · $servers servers';
  }

  @override
  String get presetBypassIran => 'Bypass Iran';

  @override
  String get presetBypassLan => 'Bypass LAN';

  @override
  String get presetDirectAll => 'All direct';

  @override
  String get presetGlobal => 'Global';

  @override
  String profilesCount(String count) {
    return '$count configs';
  }

  @override
  String get proxyDomains => 'Proxied domains';

  @override
  String get recommendedServer => 'Recommended server';

  @override
  String get recommendedServerSub => 'Recommended • lowest ping';

  @override
  String remainingGb(String gb) {
    return '$gb GB remaining';
  }

  @override
  String remainingOf(String remaining, String total) {
    return '$remaining GB remaining of $total GB';
  }

  @override
  String get remoteDns => 'Remote DNS';

  @override
  String get removeAccount => 'Remove account';

  @override
  String get restoreData => 'Restore V2Ray data';

  @override
  String get restoreFailed => 'That backup could not be restored';

  @override
  String get restoreOk => 'Data restored';

  @override
  String get routingPreset => 'Routing preset';

  @override
  String get saveAction => 'Save';

  @override
  String get savedNote => 'Saved — applies to the next connection';

  @override
  String get searchConfig => 'Search configs...';

  @override
  String get searchCountry => 'Search country...';

  @override
  String get sectionBasic => 'Server';

  @override
  String get sectionSecurity => 'Security';

  @override
  String get sectionTransport => 'Transport';

  @override
  String get secureConnection => 'Secure connection established';

  @override
  String get shareQr => 'Show QR code';

  @override
  String get shareQrHint =>
      'Scan this code in another app to import the config';

  @override
  String get signInNeeded => 'Sign-in needed';

  @override
  String get smartPick => 'Smart pick • fastest server';

  @override
  String get smartPickSub => 'The core measures and picks the best exit';

  @override
  String get smartRouting => 'Smart routing';

  @override
  String get smartRoutingSub =>
      'Regional sites go direct; when on, it saves quota';

  @override
  String get smartIranTitle => 'Smart Iran Routing';

  @override
  String get smartIranSubtitle =>
      'Iranian apps and sites go direct on covered methods';

  @override
  String get smartIranExplain =>
      'Coverage depends on the connection method. On V2Ray (including RegionHop, DNSTT and OLCRTC transports): (1) Iranian apps such as banks, Snapp, Divar, Bale and Rubika stay entirely outside the VPN; (2) Iran\'s IP ranges leave the tunnel; and (3) .ir domains and tens of thousands of other Iranian sites open directly. On the L3 bridge (only when the L3 bridge setting is on, for WireGuard/Tailscale profiles): (1) plus .ir domains only — no Iran IP ranges and no wider site list. On Mozilla, WARP and MASQUE, only (1) applies. Lantern, OpenVPN, Psiphon, URnetwork and standalone WireGuard are not covered. Applies from the next connect after you turn it on.';

  @override
  String get smartIranLists => 'Lists';

  @override
  String get smartIranIpRanges => 'Iran\'s IP ranges (V2Ray only)';

  @override
  String get smartIranDomains => 'Iranian domains';

  @override
  String get smartIranDomainsValue =>
      'V2Ray: all .ir + ~57,000 sites · bridge: .ir only';

  @override
  String get smartIranListsNote =>
      'Source: Chocolate4U/Iran-v2ray-rules, rebuilt daily. This build ships the lists from the build day; automatic refresh comes in a later build.';

  @override
  String get smartIranAppsOutside =>
      'Apps that stay outside on covered methods';

  @override
  String get smartIranNoIranianApp => 'No Iranian app found';

  @override
  String get smartIranShowAll => 'Show every app to add';

  @override
  String get smartIranIranianOnly => 'Iranian apps only';

  @override
  String get smartIranSuggested => 'Suggested';

  @override
  String get smartIranAppsNote =>
      'On covered methods, Iranian apps are found automatically; you can switch any off or add another.';

  @override
  String get smartIranNoApps => 'Could not list installed apps.';

  @override
  String smartIranIpRangesValue(String ipv4, String ipv6) {
    return 'IPv4: $ipv4 · IPv6: $ipv6';
  }

  @override
  String smartIranOutsideCount(String count) {
    return '$count app(s) will stay outside the VPN on covered methods once this is active.';
  }

  @override
  String get sniffing => 'Sniffing';

  @override
  String get socksPort => 'Local SOCKS port';

  @override
  String get sortByDelay => 'Sort by delay';

  @override
  String get sortByName => 'Sort by name';

  @override
  String get speedTest => 'Speed test';

  @override
  String get startFailed => 'The tunnel did not start — check the core logs';

  @override
  String get statusConnected => 'Connected';

  @override
  String get statusDisconnected => 'Disconnected';

  @override
  String get subAdded => 'Subscription added';

  @override
  String get subAutoUpdate => 'Auto-update';

  @override
  String get subNameHint => 'Name (optional)';

  @override
  String subUsedOf(String used, String total) {
    return '$used of $total GB used';
  }

  @override
  String get subscriptionsTitle => 'Subscriptions';

  @override
  String get tagline => 'Secure • Fast • Private';

  @override
  String get tuicNote =>
      'TUIC is saved and can be shared, but the Xray core has no TUIC outbound, so it cannot connect yet.';

  @override
  String get unsupportedProtocol => 'Core does not support this protocol';

  @override
  String get updateAll => 'Update all';

  @override
  String get updateOnLaunch => 'Update on launch when stale';

  @override
  String usedPercent(String percent) {
    return '$percent٪ used';
  }

  @override
  String get versionRow => 'Version';

  @override
  String get working => 'Working…';

  @override
  String get subUpdateFailed => 'Update failed';

  @override
  String get updateSubscriptions => 'Update subscriptions';

  @override
  String get updateThisSubscription => 'Update this subscription';

  @override
  String get manageSubscriptions => 'Manage subscriptions';

  @override
  String get subNotUpdatedYet => 'Not updated yet';

  @override
  String subUpdateFailedAttempts(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Update failed ($count attempts)',
      one: 'Update failed (1 attempt)',
    );
    return '$_temp0';
  }

  @override
  String get infoRow => 'Info';

  @override
  String get connectAction => 'Connect';

  @override
  String get disconnectAction => 'Disconnect';

  @override
  String get resetStats => 'Reset statistics';

  @override
  String get mapHome => 'Home';

  @override
  String get modePsiphon => 'Psiphon';

  @override
  String get psiphonRegionAuto => 'Automatic';

  @override
  String get psiphonExitRegion => 'Exit region';

  @override
  String get psiphonLocalProxies => 'Local proxies';

  @override
  String get psiphonVpnMode => 'VPN';

  @override
  String get psiphonProxyOnly => 'Proxy only';

  @override
  String get psiphonConnectionMode => 'Connection mode';

  @override
  String get psiphonNextConnectHint =>
      'Changes apply the next time you connect.';

  @override
  String get psiphonUpstreamProxy => 'Upstream proxy';

  @override
  String get psiphonUpstreamHint =>
      'Psiphon connects through this proxy first (optional). A URL like http://user:pass@host:port or socks5://host:port.';

  @override
  String get psiphonTransports => 'Transports';

  @override
  String get psiphonTransportsAuto => 'Automatic';

  @override
  String get psiphonNoAccount =>
      'No account needed — Psiphon is free and anonymous.';

  @override
  String get psiphonLogs => 'Psiphon logs';

  @override
  String get modeLantern => 'Lantern';

  @override
  String get lanternAutoFree => 'Automatic (Free)';

  @override
  String get lanternFreeHint =>
      'The free plan picks the server automatically — there is no server choice on the free plan.';

  @override
  String get lanternNoAccount =>
      'No account needed — Lantern\'s free plan works without sign-up.';

  @override
  String get lanternLogs => 'Lantern logs';

  @override
  String get lanternServer => 'Server';

  @override
  String get lanternDataCap => 'Free data';

  @override
  String get lanternLocalProxy => 'Local proxy';

  @override
  String get modeWarp => 'WARP+';

  @override
  String get emberBuiltBy => 'Built by Ralysnd';

  @override
  String get emberCheck => 'Check';

  @override
  String get emberInfoCheckUpdates => 'Check for updates';

  @override
  String get emberInfoLatestBuild => 'You are on the latest build';

  @override
  String get emberInfoLicenses => 'Open Source Licenses';

  @override
  String emberInfoSourceGithub(String githubRepo) {
    return 'Source on GitHub — $githubRepo';
  }

  @override
  String emberInfoUpdateAvailable(String latDigits) {
    return 'Build $latDigits is available';
  }

  @override
  String emberInfoVersionBuild(
    String versionRow,
    String latDigits,
    String latDigits2,
  ) {
    return '$versionRow $latDigits • Build $latDigits2';
  }

  @override
  String get emberView => 'View';

  @override
  String emberHome100(String value, String latDigits) {
    return '$value · $latDigits/100';
  }

  @override
  String get emberHomeAConnectionFailedRun =>
      'A connection failed. Run the DPI Strategy Lab to test which strategy carries traffic on this network.';

  @override
  String emberHomeAmneziawgHandshakeSAgo(String latDigits) {
    return 'AmneziaWG · handshake ${latDigits}s ago';
  }

  @override
  String get emberHomeAmneziawgWaitingForHandshake =>
      'AmneziaWG · waiting for handshake…';

  @override
  String get emberHomeCheckAgain => 'Check again';

  @override
  String get emberHomeCheckExitIpQuality => 'Check exit-IP quality';

  @override
  String get emberHomeChecksTheSelectedServer =>
      'Checks the selected server stage by stage and says what it finds, in plain language.';

  @override
  String get emberHomeCloudflareRefusedTheSaved =>
      'Cloudflare refused the saved WARP identity.';

  @override
  String get emberHomeConnect => 'CONNECT';

  @override
  String get emberHomeConnected => 'Connected';

  @override
  String get emberHomeConnectedTheRunningConfig =>
      'Connected — the running config is not in the list';

  @override
  String get emberHomeConnectedThisSessionRuns =>
      'Connected — this session runs over WARP.';

  @override
  String get emberHomeConnecting => 'CONNECTING';

  @override
  String get emberHomeConnectionCheck => 'Connection check';

  @override
  String emberHomeCoreRestartedThisSession(String latDigits) {
    return 'Core restarted $latDigits× this session';
  }

  @override
  String get emberHomeCouldNotCheckThe =>
      'Could not check the exit IP — the lookup service did not answer.';

  @override
  String get emberHomeDatacenterIp => 'Datacenter IP';

  @override
  String emberHomeDelayMs(String latDigits) {
    return 'Delay $latDigits ms';
  }

  @override
  String get emberHomeDisconnected => 'Disconnected';

  @override
  String get emberHomeDnsttSettings => 'DNSTT settings';

  @override
  String get emberHomeEmberwarp => 'EmberWarp';

  @override
  String get emberHomeExitAnswering => 'Exit answering';

  @override
  String get emberHomeExitLeg => 'Exit leg';

  @override
  String get emberHomeExitNotVerifiedYet => 'Exit not verified yet';

  @override
  String emberHomeFailed(String pingLabel) {
    return '$pingLabel: Failed';
  }

  @override
  String emberHomeGbLeft(String fmtGigabytes, String fmtGigabytes2) {
    return '$fmtGigabytes / $fmtGigabytes2 GB LEFT';
  }

  @override
  String get emberHomeKnownProxy => 'Known proxy';

  @override
  String get emberHomeLastDelayTestFailed => 'Last delay test failed';

  @override
  String emberHomeLastSessionEnded(String lastTeardownReason) {
    return 'Last session ended: $lastTeardownReason';
  }

  @override
  String emberHomeLeakWarning(String leakWarning) {
    return 'Leak warning: $leakWarning';
  }

  @override
  String emberHomeL3BridgeTo(String kind) {
    return 'L3 bridge → $kind';
  }

  @override
  String get emberHomeMobileNetwork => 'Mobile network';

  @override
  String get emberHomeMozillaIsNotAnswering => 'Mozilla is not answering';

  @override
  String get emberHomeMozillaNeedsAnAccount => 'Mozilla needs an account';

  @override
  String emberHomeMs(String latDigits) {
    return '$latDigits MS';
  }

  @override
  String get emberHomeNoWarpIdentityYet =>
      'No WARP identity yet — the first connect registers one (free and anonymous).';

  @override
  String get emberHomeNotDelayTestedYet => 'Not delay-tested yet';

  @override
  String get emberHomeOlcrtcSettings => 'OLCRTC settings';

  @override
  String get emberHomeOpenAccount => 'Open Account';

  @override
  String get emberHomePing => 'PING';

  @override
  String get emberHomePluginNotApplied => 'Plugin not applied';

  @override
  String get emberHomeProvingTraffic => 'Proving traffic';

  @override
  String get emberHomeRenewWarpKey => 'Renew WARP Key';

  @override
  String get emberHomeRunCheck => 'Run check';

  @override
  String get emberHomeSession => 'SESSION';

  @override
  String get emberHomeSession2 => 'Session';

  @override
  String get emberHomeSignInWithA =>
      'Sign in with a Firefox account in Account to use Mozilla. If Mozilla is blocked in this region, tap Prepare now in Account to fetch its pass through another engine first — the tunnel itself then connects directly.';

  @override
  String get emberHomeStartingMozilla => 'Starting Mozilla…';

  @override
  String emberHomeSubscription(String value) {
    return 'SUBSCRIPTION · $value';
  }

  @override
  String emberHomeTheConnectionToFailed(String value) {
    return 'The connection to $value failed. Run the DPI Strategy Lab to test which strategy carries traffic on this network.';
  }

  @override
  String get emberHomeTheEmberwarpSessionCould =>
      'The EmberWarp session could not start.';

  @override
  String get emberHomeTheMozillaCoreIs => 'The Mozilla core is still loading.';

  @override
  String get emberHomeTheMozillaCoreStopped =>
      'The Mozilla core stopped responding. Retry, or pick another engine above.';

  @override
  String get emberHomeTheSavedIdentityIs =>
      'The saved identity is dead. Renewing registers a fresh one — nothing else changes.';

  @override
  String emberHomeThisSessionIsRunning(String value) {
    return 'This session is running over $value.';
  }

  @override
  String get emberHomeThisSessionLeavesThrough =>
      'This session leaves through EmberWarp after the proxy — sites see a WARP exit.';

  @override
  String get emberHomeTraffic => 'TRAFFIC';

  @override
  String get emberHomeTunnelUp => 'Tunnel up';

  @override
  String get emberHomeUnderlay => 'Underlay';

  @override
  String get emberHomeV2raySelectedConfig => 'V2RAY · SELECTED CONFIG';

  @override
  String get emberHomeV2raySessionsConnectDirectly =>
      'V2Ray sessions connect directly.';

  @override
  String get emberHomeV2raySessionsLeaveThrough =>
      'V2Ray sessions leave through the proxy itself.';

  @override
  String get emberHomeV2raySessionsWillConnect =>
      'V2Ray sessions will connect through a DNS tunnel (DNSTT) underneath — it needs your dnstt-server running at the other end.';

  @override
  String get emberHomeV2raySessionsWillConnect2 =>
      'V2Ray sessions will connect through a Psiphon tunnel underneath.';

  @override
  String get emberHomeV2raySessionsWillConnect3 =>
      'V2Ray sessions will connect through a WebRTC video-call tunnel (OLCRTC) underneath — it needs your olcrtc server in the same call room at the other end.';

  @override
  String get emberHomeV2raySessionsWillConnect4 =>
      'V2Ray sessions will connect through the EmberWarp core underneath.';

  @override
  String get emberHomeV2raySessionsWillConnect5 =>
      'V2Ray sessions will connect through the proxy first, then leave through the EmberWarp core — extra security: the sites see a WARP exit, the proxy only sees WARP traffic.';

  @override
  String get emberHomeViaMieru => 'via Mieru';

  @override
  String get emberHomeViaSingBox => 'via sing-box';

  @override
  String get emberHomeWalksTheLiveTunnel =>
      'Walks the live tunnel stage by stage and says what it finds, in plain language.';

  @override
  String get emberHomeWarpThroughCloudflareS =>
      'WARP through Cloudflare’s MASQUE / WireGuard gateways.';

  @override
  String get emberSettingsAConfigThatFails =>
      'A config that fails 3 times on this network is badged and skipped by automatic picks until restored';

  @override
  String get emberSettingsAConnectStartsFrom =>
      'A connect starts from the fastest tested member of the config\'s group instead of the tapped one; failover still walks the group if it fails. Off: the tapped config starts, as before.';

  @override
  String get emberSettingsADifferentBrowserFingerprint =>
      'A different browser fingerprint (Chrome, Firefox, Safari, iOS) on each new connection, for configs that do not set their own';

  @override
  String get emberSettingsAFailedSubscriptionFetch =>
      'A failed subscription fetch retries over the other transport and explains the failure in plain words';

  @override
  String emberSettingsAFixedHttpProxy(String browserPort) {
    return 'A fixed HTTP proxy on 127.0.0.1:$browserPort while connected. Point your browser at it yourself — nothing is configured for you.';
  }

  @override
  String get emberSettingsANewRuleIn => 'A new rule in the visual builder';

  @override
  String get emberSettingsASingleDelayTest =>
      'A single delay test also measures a second round while the test connection is still open, and the server list shows that warm value beside the cold one';

  @override
  String get emberSettingsAccountsHostedProxiesAnd =>
      'Accounts, hosted proxies and balances';

  @override
  String get emberSettingsAddRule => 'Add rule';

  @override
  String get emberSettingsAfterASubscriptionUpdate =>
      'After a subscription update, its servers\' names are resolved right away and the answers kept, so a name that stops resolving is spotted at update time, not at connect time';

  @override
  String get emberSettingsAllApps => 'All apps';

  @override
  String get emberSettingsAllDnsPresets => 'All DNS presets';

  @override
  String get emberSettingsAnyoneOnYourWi =>
      'Anyone on your Wi-Fi can use the tunnel.';

  @override
  String get emberSettingsAppLock => 'App lock';

  @override
  String get emberSettingsAppUpdates => 'App updates';

  @override
  String get emberSettingsAppliesAtNextConnect => 'Applies at next connect.';

  @override
  String get emberSettingsAppliesTheFragmentSplit =>
      'Applies the fragment split inside the connection (FinalMask) instead of through a chained dialer — the newer core mechanism. Off: the chained dialer, as before.';

  @override
  String get emberSettingsAppliesThePacketSize =>
      'Applies the packet-size band a gecko config carries in its link (gecko min/max packet size) through the sing-box engine. Off: gecko configs connect without the size band, as before.';

  @override
  String emberSettingsAppliesToVlessVmess(String muxSub) {
    return '$muxSub Applies to VLESS, VMess, Trojan and Shadowsocks configs.';
  }

  @override
  String get emberSettingsAppliesToWireguardLantern =>
      'Applies to WireGuard, Lantern and Psiphon tunnels. The V2Ray core uses the remote DNS above.';

  @override
  String get emberSettingsAsIs => 'As is';

  @override
  String get emberSettingsAssistantAllowChanges => 'Assistant: allow changes';

  @override
  String get emberSettingsAssistantAllowChecks => 'Assistant: allow checks';

  @override
  String get emberSettingsAssistantDiagnostics => 'Assistant diagnostics';

  @override
  String get emberSettingsAttributeEachSessionS =>
      'Attribute each session\'s battery drain to the engine that was connected (an estimate)';

  @override
  String get emberSettingsAutoFastestGroup => 'Auto-fastest group';

  @override
  String get emberSettingsAutoMtuDiscovery => 'Auto MTU discovery';

  @override
  String get emberSettingsAutomaticPicksPreferThe =>
      'Automatic picks prefer the protocol shape this network answers, learned from past connects. Off: picks are protocol-blind, as before.';

  @override
  String get emberSettingsAutomationDiagnostics => 'Automation & diagnostics';

  @override
  String get emberSettingsBackupSavedToA => 'Backup saved to a file';

  @override
  String get emberSettingsBalancerGroupsQuarantineMembers =>
      'Balancer groups quarantine members that keep failing and promote reserves in their place. Off: groups are built exactly as before.';

  @override
  String get emberSettingsBatteryReport => 'Battery report';

  @override
  String get emberSettingsBatteryUsageReport => 'Battery usage report';

  @override
  String get emberSettingsBeforeAV2rayConnect =>
      'Before a V2Ray connect, warn about other VPN or filtering apps and VPN setups that can interfere with the tunnel. The warning never blocks the connect.';

  @override
  String get emberSettingsBetaNewestReleaseIncluding =>
      'Beta — newest release, including pre-releases';

  @override
  String get emberSettingsBlockAdsTrackers => 'Block ads & trackers';

  @override
  String get emberSettingsBlockAllTrafficWhile =>
      'Block all traffic while the tunnel is down, including the auto-reconnect wait. Psiphon, Lantern and OpenVPN sessions are covered too (build 2125), URnetwork sessions since build 2156; Mozilla and AmneziaWG are not.';

  @override
  String get emberSettingsBlockAllTrafficWhile2 =>
      'Block all traffic while the tunnel is down, including the auto-reconnect wait.';

  @override
  String get emberSettingsBlockQuicAllUdp => 'Block QUIC (all UDP/443)';

  @override
  String get emberSettingsBrowserPort => 'Browser port';

  @override
  String get emberSettingsBrowserSignInFallback => 'Browser sign-in fallback';

  @override
  String get emberSettingsBuildATwoHop =>
      'Build a two-hop route: an underlay engine under one of your configs';

  @override
  String get emberSettingsBuildRoutingRulesAs =>
      'Build routing rules as condition cards instead of raw lists';

  @override
  String get emberSettingsByedpiDesyncHop => 'ByeDPI desync hop';

  @override
  String get emberSettingsBypassChina => 'Bypass China';

  @override
  String get emberSettingsBypassIran => 'Bypass Iran';

  @override
  String get emberSettingsBypassLan => 'Bypass LAN';

  @override
  String get emberSettingsCamouflageIcon => 'Camouflage icon';

  @override
  String get emberSettingsCancel => 'CANCEL';

  @override
  String get emberSettingsCancelDownload => 'Cancel download';

  @override
  String get emberSettingsChangesCouldNotBe =>
      'Changes could not be saved to disk';

  @override
  String emberSettingsCheckTheseLines(String value) {
    return 'Check these lines: $value';
  }

  @override
  String get emberSettingsCheckingGithub => 'Checking GitHub…';

  @override
  String get emberSettingsClear => 'Clear';

  @override
  String get emberSettingsConcurrentStreamsPerConnection =>
      'Concurrent streams per connection';

  @override
  String get emberSettingsConfigMixins => 'Config mixins';

  @override
  String emberSettingsConfigSCutRestore(String length) {
    return '$length config(s) cut — restore them here';
  }

  @override
  String get emberSettingsConflictWarnings => 'Conflict warnings';

  @override
  String get emberSettingsConnectToWiFi =>
      'Connect to Wi-Fi to see the address.';

  @override
  String get emberSettingsConnectedButBlockedAlert =>
      'Connected-but-blocked alert';

  @override
  String get emberSettingsAutoFreezeDiagnostics =>
      'Automatic freeze & tunnel diagnostics';

  @override
  String get emberSettingsAutoFreezeDiagnosticsSub =>
      'Journal a freeze finding and probe 4 fixed sites through the tunnel when a proof fails. Off: nothing runs automatically; manual checks still work';

  @override
  String get emberSettingsConnectionColumns => 'Connection columns';

  @override
  String get emberSettingsCopied => 'Copied.';

  @override
  String get emberSettingsCoreCrashAutoRecovery => 'Core crash auto-recovery';

  @override
  String get emberSettingsCoreEngineAndCrash =>
      'Core, engine and crash logs for every engine';

  @override
  String get emberSettingsCoreSettings => 'Core settings';

  @override
  String get emberSettingsCoresTestingAtOnceWhen =>
      'Cores testing at once when pinging a subscription or group';

  @override
  String get emberSettingsCouldNotBeRead =>
      'Could not be read from the core — tap to retry';

  @override
  String get emberSettingsCreatedOnTheNext => 'Created on the next fetch';

  @override
  String get emberSettingsCurrentVersion => 'Current version';

  @override
  String get emberSettingsCustomChains => 'Custom chains';

  @override
  String get emberSettingsCustomDnsHosts => 'Custom DNS hosts';

  @override
  String emberSettingsCutAfterConsecutiveUnanswered(
    String pingSweepFailStrikes,
  ) {
    return 'Cut after $pingSweepFailStrikes consecutive unanswered sweeps';
  }

  @override
  String get emberSettingsDailyProblemReport => 'Daily problem report';

  @override
  String emberSettingsDamagedSkipped(
    String restoreOk,
    String skipped,
    String value,
  ) {
    return '$restoreOk $skipped damaged $value skipped.';
  }

  @override
  String get emberSettingsDedicatedBrowserPort => 'Dedicated browser port';

  @override
  String get emberSettingsDelayBetweenFragmentsMs =>
      'Delay between fragments (ms)';

  @override
  String get emberSettingsDelayTestTimeout => 'Delay test timeout';

  @override
  String get emberSettingsDelayTestsTheStarred =>
      'Delay-tests the starred configs on an interval so dead favourites are visible before you need them';

  @override
  String get emberSettingsDestinationOverrideForHttp =>
      'Destination override for HTTP traffic';

  @override
  String get emberSettingsDestinationOverrideForQuic =>
      'Destination override for QUIC traffic';

  @override
  String get emberSettingsDestinationOverrideForTls =>
      'Destination override for TLS (SNI)';

  @override
  String get emberSettingsDeviceHwidHeader => 'Device HWID header';

  @override
  String get emberSettingsDeviceId => 'Device ID';

  @override
  String get emberSettingsDeviceIdCopied => 'Device ID copied';

  @override
  String get emberSettingsDiagnosticsPullByQr => 'Diagnostics pull by QR';

  @override
  String get emberSettingsDialThroughTheByedpi =>
      'Dial through the ByeDPI desync proxy in front of the proxy server — the DPI Lab’s zap strategies, picked by hand. Applies at next connect.';

  @override
  String get emberSettingsDisableDnsCache => 'Disable DNS cache';

  @override
  String emberSettingsDisconnectsAtPerSession(String latDigits) {
    return 'Disconnects at $latDigits per session (warns at 80%)';
  }

  @override
  String get emberSettingsDisconnectsTheRunningEngine =>
      'Disconnects the running engine when the device sleeps, instead of holding the tunnel overnight. Acts while the app process is alive. Off: sleep behaviour is unchanged.';

  @override
  String get emberSettingsDiscoverWorkingEndpointsWith =>
      'Discover working endpoints with the SenPaiScanner engine; import the top results as profiles';

  @override
  String get emberSettingsDnsFallback => 'DNS fallback';

  @override
  String get emberSettingsDnsGroup => 'DNS group';

  @override
  String get emberSettingsDnsTcpTlsFirst =>
      'DNS → TCP → TLS → first request, with the remedy for the first failed rung';

  @override
  String get emberSettingsDownloadedReadyToInstall =>
      'Downloaded — ready to install · UNVERIFIED (the feed published no checksum)';

  @override
  String get emberSettingsDownloadedReadyToInstall2 =>
      'Downloaded — ready to install · checksum verified';

  @override
  String emberSettingsDownloading(String latDigits) {
    return 'Downloading… $latDigits%';
  }

  @override
  String get emberSettingsDpiLabRacing => 'DPI Lab racing';

  @override
  String get emberSettingsDpiStrategyLab => 'DPI Strategy Lab';

  @override
  String get emberSettingsDropsEveryUdpPacket =>
      'Drops every UDP packet to port 443, QUIC or not, so apps fall back to TCP. V2Ray sessions only — it does not cover DNS-over-QUIC, which resolves on the local endpoint (build 2125, audit A25-35).';

  @override
  String get emberSettingsDynamicProtocolSelection =>
      'Dynamic protocol selection (V2Ray only)';

  @override
  String get emberSettingsEmberBackup => 'Ember backup';

  @override
  String get emberSettingsEmberKeptACopy =>
      'Ember kept a copy of the damaged file and started from defaults. Your app lock PIN and GitHub sync sign-in did not survive — set them up again here.';

  @override
  String get emberSettingsEnablesTheScanPage =>
      'Enables the scan page: real TLS handshakes to candidate fronts, ranked by answer time';

  @override
  String get emberSettingsEncryptedBackupOfYour =>
      'Encrypted backup of your configs in your own GitHub';

  @override
  String get emberSettingsEngineLogs => 'Engine logs';

  @override
  String get emberSettingsEnterAPassword => 'Enter a password.';

  @override
  String get emberSettingsEnterAPortBetween =>
      'Enter a port between 1024 and 65535.';

  @override
  String get emberSettingsEnterAPortNumber => 'Enter a port number.';

  @override
  String get emberSettingsEnterAUsername => 'Enter a username.';

  @override
  String get emberSettingsEnterAUsernameAnd =>
      'Enter a username and password — until then the local proxies have no login.';

  @override
  String get emberSettingsEnterAUsernameAnd2 =>
      'Enter a username and password — until then the shared proxy has no login.';

  @override
  String emberSettingsEveryMinutes(String scheduledTestIntervalMin) {
    return 'Every $scheduledTestIntervalMin minutes';
  }

  @override
  String get emberSettingsExcludedExitCountries => 'Excluded exit countries';

  @override
  String get emberSettingsExitMonitor => 'Exit monitor';

  @override
  String get emberSettingsExperimentalMozillaSServers =>
      'Experimental: Mozilla\'s servers may not accept HTTP/1.1. If the connection fails, switch back to HTTP/2.';

  @override
  String get emberSettingsFallbackChain => 'Fallback chain';

  @override
  String get emberSettingsFallbackDns => 'Fallback DNS';

  @override
  String get emberSettingsFallbackGroups => 'Fallback groups';

  @override
  String get emberSettingsFastFailover => 'Fast failover';

  @override
  String get emberSettingsFetchARemoteRule =>
      'Fetch a remote rule-set and merge it into the custom rule lists above';

  @override
  String get emberSettingsFetchViaTunnel => 'Fetch via tunnel';

  @override
  String get emberSettingsFetchedThroughAnotherEngine =>
      'Fetched through another engine; tap Prepare to refresh it';

  @override
  String get emberSettingsFilteringProbe => 'Filtering probe';

  @override
  String get emberSettingsFindingTheLocalAddress =>
      'Finding the local address…';

  @override
  String get emberSettingsFindsWhichFrontsThis =>
      'Finds which fronts this network lets through';

  @override
  String get emberSettingsFixedPerEngineV2ray =>
      'Fixed per engine: V2Ray and WARP offer Pause and Switch server; Psiphon, Lantern and OpenVPN offer Disconnect.';

  @override
  String get emberSettingsForTheDomainsIn =>
      'For the domains in your rules, the sing-box engine shows a filter a fake TLS hello with a decoy name before the real handshake. Off: no fake hellos, as before.';

  @override
  String get emberSettingsFragmentInterval => 'Fragment interval';

  @override
  String get emberSettingsFragmentLength => 'Fragment length';

  @override
  String get emberSettingsFragmentPackets => 'Fragment packets';

  @override
  String get emberSettingsFragmentViaFinalmask => 'Fragment via FinalMask';

  @override
  String get emberSettingsGatherConfigsIntoGroups =>
      'Gather configs into groups by your own rules (protocol, name, latency, …)';

  @override
  String get emberSettingsGeckoPacketSizesHysteria2 =>
      'Gecko packet sizes (Hysteria2)';

  @override
  String get emberSettingsGlobalAndIranianResolvers =>
      'Global and Iranian resolvers — fills the remote DNS field';

  @override
  String get emberSettingsGlobalAndIranianResolvers2 =>
      'Global and Iranian resolvers — fills the local DNS field';

  @override
  String get emberSettingsGoogleCloudflareAndQuad9 =>
      'Google, Cloudflare and Quad9 asked in turn; the working one sticks';

  @override
  String get emberSettingsGuardianPass => 'Guardian pass';

  @override
  String get emberSettingsGuidedDiagnosis => 'Guided diagnosis';

  @override
  String get emberSettingsHealthTestInterval => 'Health test interval';

  @override
  String emberSettingsHiddenTapToChoose(String latDigits) {
    return '$latDigits hidden — tap to choose what the connections view shows';
  }

  @override
  String get emberSettingsHoursBetweenAutomaticSubscription =>
      'Hours between automatic subscription updates';

  @override
  String get emberSettingsHowLongEachTest =>
      'How long each test request waits for an answer';

  @override
  String get emberSettingsHowOftenTheScheduled =>
      'How often the scheduled test may run';

  @override
  String get emberSettingsHowThisNetworkTreats =>
      'How this network treats UDP, DNS and TLS names';

  @override
  String get emberSettingsHowTunnelPacketsReach =>
      'How tunnel packets reach the V2Ray core. Hev is the new bridge; Legacy tunlink is the pre-2155 one. Applies at next connect.';

  @override
  String get emberSettingsIfAConnectedConfig =>
      'If a connected config dies, move to the next in its group automatically — a manual connect always tries exactly the config you picked';

  @override
  String get emberSettingsIfASidecarEngine =>
      'If a sidecar engine (sing-box, Mieru, Sudoku) stops mid-session, restart just that engine once — the tunnel stays up — before falling back to reconnecting the whole session';

  @override
  String get emberSettingsIfNoMatch => 'If no match';

  @override
  String get emberSettingsIfTheTunnelDrops =>
      'If the tunnel drops by itself, reconnect automatically. A manual disconnect never reconnects.';

  @override
  String get emberSettingsIfTheTunnelFreezes =>
      'If the tunnel freezes, switch shapes and then configs automatically';

  @override
  String get emberSettingsIfTheV2rayCore =>
      'If the V2Ray core itself crashes mid-session, restart it in place (up to the restart budget) instead of closing the VPN at once; when it cannot be revived the session still closes and says why';

  @override
  String get emberSettingsImportRuleSetFrom => 'Import rule-set from URL';

  @override
  String get emberSettingsImportSafetyFilter => 'Import safety filter';

  @override
  String emberSettingsImportedEntriesFromRule(
    String convertedValues,
    String convertedEntries,
    String value,
  ) {
    return 'Imported $convertedValues entries from $convertedEntries rule(s).$value';
  }

  @override
  String get emberSettingsInstallUnverified => 'Install — UNVERIFIED';

  @override
  String get emberSettingsInterfaceMtuForEvery =>
      'Interface MTU for every engine — smaller values help on networks that fragment packets. Applies at next connect.';

  @override
  String get emberSettingsIpVersionForMozilla =>
      'IP version for Mozilla servers';

  @override
  String get emberSettingsIranFeatures2147 => 'Iran features (2147)';

  @override
  String get emberSettingsIsoCountryCodesE =>
      'ISO country codes (e.g. IR, CN, RU). Automatic selection skips configs that exit there; tapping one yourself still connects it.';

  @override
  String get emberSettingsJournalAPlainWarning =>
      'Journal a plain warning when a connected session carries no traffic';

  @override
  String get emberSettingsKeepAReadingOf =>
      'Keep a reading of your direct address while no session runs, and warn if a connected session\'s exit turns out to be that same address — the sign traffic is escaping the tunnel';

  @override
  String emberSettingsKeys(String latDigits) {
    return '$latDigits keys';
  }

  @override
  String get emberSettingsKillSwitch => 'Kill switch';

  @override
  String get emberSettingsLanSharing => 'LAN sharing';

  @override
  String get emberSettingsLauncherShortcuts => 'Launcher shortcuts';

  @override
  String get emberSettingsLeakDetectionWarnings => 'Leak detection warnings';

  @override
  String get emberSettingsLeakTest => 'Leak test';

  @override
  String get emberSettingsLegacyTunlink => 'Legacy tunlink';

  @override
  String get emberSettingsLiveUpDownRates =>
      'Live up/down rates in the VPN notification';

  @override
  String get emberSettingsLocalDnsPresets => 'Local DNS presets';

  @override
  String get emberSettingsLocalProxy => 'Local proxy';

  @override
  String get emberSettingsLongPressTheApp =>
      'Long-press the app icon to connect straight to a starred config';

  @override
  String get emberSettingsMuxConcurrency => 'Mux concurrency';

  @override
  String get emberSettingsNamesUnsupportedProtocolsAt =>
      'Names unsupported protocols at import and warns about local endpoints and tracker-shaped link payloads. Warns — never blocks';

  @override
  String get emberSettingsNoConfigSelected => 'No config selected';

  @override
  String get emberSettingsNoProblemsRecordedToday =>
      'No problems recorded today';

  @override
  String get emberSettingsNoiseDecoyHysteria2 => 'Noise decoy (Hysteria2)';

  @override
  String get emberSettingsNotCheckedYet => 'Not checked yet';

  @override
  String get emberSettingsNotDownloadedYetUntil =>
      'Not downloaded yet — until they arrive, every destination rides the proxy. The app retries automatically.';

  @override
  String get emberSettingsNothingQuarantined => 'Nothing quarantined';

  @override
  String get emberSettingsNotificationActions => 'Notification actions';

  @override
  String get emberSettingsOffAFailedConnect =>
      'Off — a failed connect stays failed';

  @override
  String get emberSettingsOffNothingIsRecorded => 'Off — nothing is recorded';

  @override
  String get emberSettingsOffSessionsAreNot => 'Off — sessions are not capped';

  @override
  String get emberSettingsOffSetADonor =>
      'Off — set a donor in Account to fetch the pass';

  @override
  String get emberSettingsOffSetAPin => 'Off — set a PIN to gate the app';

  @override
  String get emberSettingsOffTheLauncherShows =>
      'Off — the launcher shows the Ember icon';

  @override
  String emberSettingsOn(String value) {
    return 'On — $value';
  }

  @override
  String get emberSettingsOnAFailedConnect =>
      'On a failed connect, try the next server in the same location right away';

  @override
  String get emberSettingsOnAPinIs => 'On — a PIN is asked when the app opens';

  @override
  String get emberSettingsOnBootUntrustedWi =>
      'On — boot, untrusted Wi-Fi, network change';

  @override
  String get emberSettingsOnDemand => 'On demand';

  @override
  String get emberSettingsOnMobileData => 'On mobile data';

  @override
  String get emberSettingsOnPinOrBiometrics =>
      'On — PIN or biometrics asked when the app opens';

  @override
  String get emberSettingsOnProblemsAreJournaled =>
      'On — problems are journaled for the daily digest';

  @override
  String get emberSettingsOnTheLauncherShows =>
      'On — the launcher shows a plain \"Notes\" icon';

  @override
  String get emberSettingsOnWiFi => 'On Wi-Fi';

  @override
  String get emberSettingsOnePerLineName =>
      'One per line: name = IP. Answered by the tunnel’s DNS before any resolver is asked.';

  @override
  String get emberSettingsOneTapRoutingExceptions =>
      'One-tap routing exceptions for known services';

  @override
  String get emberSettingsOpenTheSenpaiScanner => 'Open the Senpai scanner';

  @override
  String get emberSettingsOpenTheStrategyLab => 'Open the Strategy Lab';

  @override
  String get emberSettingsOtherDevicesMustLog =>
      'Other devices must log in to use the tunnel';

  @override
  String get emberSettingsOtherDevicesOnYour =>
      'Other devices on your Wi-Fi can use this tunnel as a proxy. Applies at next connect.';

  @override
  String get emberSettingsPanelLocationsExitsAnd =>
      'Panel locations, exits and connect';

  @override
  String get emberSettingsPanelsWillSeeA => 'Panels will see a new device';

  @override
  String get emberSettingsPerServiceExceptions => 'Per-service exceptions';

  @override
  String get emberSettingsPingSweepAutoCut => 'Ping sweep & auto-cut';

  @override
  String get emberSettingsPreResolveSubscriptionServers =>
      'Pre-resolve subscription servers';

  @override
  String emberSettingsPriorityFailover(String name) {
    return 'Priority failover: $name';
  }

  @override
  String get emberSettingsPrivacySync => 'Privacy & sync';

  @override
  String get emberSettingsProbesLabCandidatesFour =>
      'Probes Lab candidates four at a time instead of one by one — faster, and the cores contend';

  @override
  String get emberSettingsProbesThePathBefore =>
      'Probes the path before connecting and uses the largest MTU that answers';

  @override
  String emberSettingsProbesThePathBefore2(String autoMtuFound) {
    return 'Probes the path before connecting and uses the largest MTU that answers — last found $autoMtuFound';
  }

  @override
  String emberSettingsProblemRecordedToday(String latDigits, String value) {
    return '$latDigits problem$value recorded today';
  }

  @override
  String get emberSettingsProfilesInside => 'Profiles inside';

  @override
  String get emberSettingsProviderDnsForServers => 'Provider DNS for servers';

  @override
  String get emberSettingsQuarantineList => 'Quarantine list';

  @override
  String get emberSettingsRaceTheFallbackGroup =>
      'Race the fallback group\'s endpoints in parallel and dial the first that answers';

  @override
  String emberSettingsRalysndEmberBuild(String appVersion, String latDigits) {
    return 'Ralysnd Ember $appVersion • build $latDigits';
  }

  @override
  String get emberSettingsRandomizedFragmentGeometry =>
      'Randomized fragment geometry';

  @override
  String get emberSettingsReChecksTheExit =>
      'Re-checks the exit every minute while connected and journals a mid-session exit move';

  @override
  String get emberSettingsReTestEveryConfig =>
      'Re-test the selected subscription with the real delay test on a schedule while the app runs';

  @override
  String get emberSettingsReceiveFromAnotherDevice =>
      'Receive from another device';

  @override
  String get emberSettingsReconnectAttempts => 'Reconnect attempts';

  @override
  String get emberSettingsReconnectDelay => 'Reconnect delay';

  @override
  String get emberSettingsRecordEachConfigS =>
      'Record each config\'s traffic by the hour, for the chart below';

  @override
  String get emberSettingsRegenerateDeviceId => 'Regenerate device ID';

  @override
  String get emberSettingsRegionhopServerPsiphonExits =>
      'RegionHop (server Psiphon exits)';

  @override
  String emberSettingsReleaseIsPublishedBut(String value) {
    return 'Release $value is published, but its version tag has no build number to compare with yours';
  }

  @override
  String get emberSettingsRequireALoginOn => 'Require a login on this device';

  @override
  String get emberSettingsRequireUsernameAndPassword =>
      'Require username and password';

  @override
  String get emberSettingsResidentialExitsAddAn =>
      'Residential exits — add an account';

  @override
  String get emberSettingsResilientSubscriptionDownload =>
      'Resilient subscription download';

  @override
  String emberSettingsResolutionOrder(String primaryResolver, String value) {
    return 'Resolution order: $primaryResolver$value';
  }

  @override
  String get emberSettingsResolveASubscriptionS =>
      'Resolve a subscription\'s server names through the DNS set on that subscription (in its editor), not the network\'s resolver';

  @override
  String get emberSettingsResolveThroughAdguardS =>
      'Resolve through AdGuard’s filtering DNS';

  @override
  String get emberSettingsResumeDownload => 'Resume download';

  @override
  String get emberSettingsRetry => 'Retry';

  @override
  String get emberSettingsReuseTunOnReconnect => 'Reuse TUN on reconnect';

  @override
  String get emberSettingsL3Bridge => 'L3 bridge (WireGuard / Tailscale)';

  @override
  String get emberSettingsL3BridgeOnlyWireguardTailscale =>
      'WireGuard / Tailscale only — forwards TUN traffic at L3, no SOCKS hop';

  @override
  String get emberSettingsRotateTlsFingerprint => 'Rotate TLS fingerprint';

  @override
  String get emberSettingsRoutingByNetworkType => 'Routing by network type';

  @override
  String get emberSettingsRoutingLists => 'Routing lists';

  @override
  String get emberSettingsRoutingPresetForMobile =>
      'Routing preset for mobile networks';

  @override
  String get emberSettingsRoutingPresetForWi =>
      'Routing preset for Wi-Fi networks';

  @override
  String emberSettingsRule(String length, String value) {
    return '$length rule$value';
  }

  @override
  String get emberSettingsRuleSetImport => 'Rule-set import';

  @override
  String get emberSettingsRunDiscoverySeeRemembered =>
      'Run discovery, see remembered networks';

  @override
  String get emberSettingsRunSniScan => 'Run SNI scan';

  @override
  String get emberSettingsSave => 'SAVE';

  @override
  String get emberSettingsSaveCancelled => 'Save cancelled';

  @override
  String get emberSettingsSaveToFile => 'Save to file';

  @override
  String emberSettingsSavedChain(String latDigits, String value) {
    return '$latDigits saved chain$value';
  }

  @override
  String get emberSettingsScanResumeImportTop =>
      'Scan, resume, import top results';

  @override
  String get emberSettingsScheduledConfigHealthTest =>
      'Scheduled config health test';

  @override
  String get emberSettingsScheduledTestInterval => 'Scheduled test interval';

  @override
  String get emberSettingsScheduledTestIntervalMinutes =>
      'Scheduled test interval (minutes)';

  @override
  String get emberSettingsScheduledTests => 'Scheduled tests';

  @override
  String emberSettingsSecondsWithoutDownlinkBefore(
    String stallFailoverSeconds,
  ) {
    return '$stallFailoverSeconds seconds without downlink before the move';
  }

  @override
  String get emberSettingsSelected => 'SELECTED';

  @override
  String get emberSettingsSelectedOnly => 'Selected only';

  @override
  String get emberSettingsSelfHealingBalancerPools =>
      'Self-healing balancer pools';

  @override
  String get emberSettingsSendThisDeviceS =>
      'Send this device\'s stable ID (x-hwid) when fetching subscriptions — some panels require it';

  @override
  String emberSettingsSendsMatchesTo(String outboundTag, String value) {
    return 'Sends matches to $outboundTag$value';
  }

  @override
  String get emberSettingsSendsRandomDecoyPackets =>
      'Sends random decoy packets on the Hysteria2 socket just before the real handshake, so a filter\'s first read is noise. Off: no decoy packets, as before.';

  @override
  String get emberSettingsSenpaiScanner => 'Senpai scanner';

  @override
  String get emberSettingsServesShadowsocksConfigsWhose =>
      'Serves Shadowsocks configs whose link carries a shadow-tls plugin through the sing-box engine, with the TLS front applied (TCP only — ShadowTLS cannot relay UDP). Off: those configs connect without the plugin, as before.';

  @override
  String get emberSettingsServesSshConfigsThrough =>
      'Serves ssh:// configs through the sidecar (TCP only). Off: an SSH config refuses in plain words';

  @override
  String get emberSettingsServesSudokuProfilesThrough =>
      'Serves Sudoku profiles through the bundled Sudoku engine. Sudoku exists only in Hiddify\'s sing-box fork, so it rides its own engine binary. Off: a Sudoku profile will not connect.';

  @override
  String get emberSettingsSessionDataBudget => 'Session data budget';

  @override
  String get emberSettingsSetUpEncryptedBackup =>
      'Set up — encrypted backup in your own gist';

  @override
  String get emberSettingsSetUpThePanel => 'Set up the panel connection';

  @override
  String emberSettingsSettings(String name) {
    return '$name settings';
  }

  @override
  String emberSettingsSettingsAreKeptOnly(String saveError) {
    return 'Settings are kept only until the app closes. ($saveError)';
  }

  @override
  String get emberSettingsSettingsNotSaving => 'Settings not saving';

  @override
  String get emberSettingsSettingsProtected => 'Settings protected';

  @override
  String get emberSettingsSettingsRecovered => 'Settings recovered';

  @override
  String get emberSettingsShadowtlsFrontingShadowsocks =>
      'ShadowTLS fronting (Shadowsocks)';

  @override
  String get emberSettingsShare => 'Share';

  @override
  String get emberSettingsShareOnLocalNetwork => 'Share on local network';

  @override
  String get emberSettingsShowLess => 'Show less';

  @override
  String get emberSettingsShowMore => 'Show more';

  @override
  String get emberSettingsSidecarFaultIsolation => 'Sidecar fault isolation';

  @override
  String get emberSettingsSmartDialRacing => 'Smart dial racing';

  @override
  String get emberSettingsSmartGroupRules => 'Smart group rules';

  @override
  String get emberSettingsSmartGroups => 'Smart groups';

  @override
  String get emberSettingsSniSpoofingRules => 'SNI spoofing rules';

  @override
  String get emberSettingsSniSpoofingSingBox =>
      'SNI spoofing (sing-box engine)';

  @override
  String get emberSettingsSniffHttp => 'Sniff HTTP';

  @override
  String get emberSettingsSniffQuic => 'Sniff QUIC';

  @override
  String get emberSettingsSniffTls => 'Sniff TLS';

  @override
  String get emberSettingsSniffGuard => 'Sniff guard';

  @override
  String get emberSettingsSniffGuardCaption =>
      'Hide the first TLS and QUIC handshake packet from relays that redirect by SNI, learning per path which relays need it; off by default';

  @override
  String get emberSettingsSniffGuardRememberRelays => 'Remember guarded relays';

  @override
  String get emberSettingsSniffGuardRememberCaption =>
      'Keep the learned list of guarded relays across restarts; off by default';

  @override
  String get emberSettingsSniffGuardMaskedSniOnly => 'Only masked-SNI profiles';

  @override
  String get emberSettingsSniffGuardMaskedSniOnlyCaption =>
      'Apply the guard only to profiles whose SNI is set and differs from the server address; on by default';

  @override
  String get emberSettingsSpeedInNotification => 'Speed in notification';

  @override
  String get emberSettingsSplitLengthInBytes => 'Split length in bytes';

  @override
  String get emberSettingsSplitsTheTlsHello =>
      'Splits the TLS hello across fragments on handshakes the sing-box engine terminates (TUIC, AnyTLS, Snell, Naive and diverted configs). Off: those hellos travel whole, as before.';

  @override
  String get emberSettingsSshEngine => 'SSH engine';

  @override
  String get emberSettingsStableTheLatestFinished =>
      'Stable — the latest finished release';

  @override
  String get emberSettingsStagedChecksWithThe =>
      'Staged checks with the remedy for the first failed step';

  @override
  String get emberSettingsStallFailover => 'Stall failover';

  @override
  String get emberSettingsStallFailoverWindow => 'Stall failover window';

  @override
  String get emberSettingsStallFailoverWindowSeconds =>
      'Stall failover window (seconds)';

  @override
  String get emberSettingsStallWatchdog => 'Stall watchdog';

  @override
  String get emberSettingsStopVpnWhenThe =>
      'Stop VPN when the screen turns off';

  @override
  String get emberSettingsStunNatTest => 'STUN / NAT test';

  @override
  String get emberSettingsSubscriptionRefresh => 'Subscription refresh';

  @override
  String get emberSettingsSubscriptionRefreshesTheApp =>
      'Subscription refreshes, the app update check and RegionHop panel calls ride the running tunnel instead of the open network';

  @override
  String get emberSettingsSubscriptionsInside => 'Subscriptions inside';

  @override
  String get emberSettingsSudokuHiddifyEngine => 'Sudoku (Hiddify engine)';

  @override
  String get emberSettingsSweepCutThreshold => 'Sweep cut threshold';

  @override
  String get emberSettingsSweepCutThresholdSweeps =>
      'Sweep cut threshold (sweeps)';

  @override
  String get emberSettingsSweepsADelayTest =>
      'Sweeps a delay test over every config (hourly while on); configs that keep not answering are cut to the quarantine list — restorable, never deleted';

  @override
  String get emberSettingsSyncViaGithub => 'Sync via GitHub';

  @override
  String get emberSettingsGroupPingParallelism => 'Group ping parallelism';

  @override
  String get emberSettingsTestWhichEvasionStrategy =>
      'Test which evasion strategy carries traffic on this network, remember the winner per network, and dial it first there';

  @override
  String emberSettingsText(String restoreOk, String value, String value2) {
    return '$restoreOk $value$value2';
  }

  @override
  String get emberSettingsThatIsNotAn => 'That is not an http(s) URL.';

  @override
  String get emberSettingsTheAssistantMayAlso =>
      'The assistant may also act on what it finds (for example switch the exit) — off, it only reports';

  @override
  String get emberSettingsTheAssistantMayRun =>
      'The assistant may run read-only diagnostics (DNS, TCP, TLS and exit checks)';

  @override
  String get emberSettingsTheBackupCouldNot =>
      'The backup could not be created.';

  @override
  String emberSettingsTheConnectionModeDid(String value) {
    return 'The connection mode did not change: $value';
  }

  @override
  String emberSettingsTheCoreDidNot(String value) {
    return 'The core did not accept that change: $value';
  }

  @override
  String get emberSettingsTheCoreReResolves =>
      'The core re-resolves every name instead of serving its cache';

  @override
  String get emberSettingsTheFileIsStill =>
      'The file is still there, so Ember is not overwriting it — your settings are safe, but changes will not be saved until the app restarts and can read the file.';

  @override
  String get emberSettingsTheFragmentLengthAnd =>
      'The fragment length and interval above become ranges (half to double); the core picks a fresh cut per connection. Off: the fixed values are used, as before.';

  @override
  String get emberSettingsTheGuardianPassIs => 'The Guardian pass is ready';

  @override
  String get emberSettingsTheGuidedConnectionCheck =>
      'The guided connection check also asks two public STUN servers for the mapped address through a throwaway core and classifies the NAT (cone, symmetric, or UDP-blocked)';

  @override
  String get emberSettingsTheLocalSocksAnd =>
      'The local SOCKS and HTTP proxies ask for a username and password. The LAN sharing login above stays separate.';

  @override
  String get emberSettingsTheLogsPageOffers =>
      'The Logs page offers a row that serves the problem report (never raw logs) on this network behind a one-time QR code, only while its dialog is open';

  @override
  String get emberSettingsTheNotificationSettingDid =>
      'The notification setting did not change';

  @override
  String get emberSettingsThePassCouldNot => 'The pass could not be fetched';

  @override
  String emberSettingsTheRuleSetCould(String value) {
    return 'The rule-set could not be imported: $value';
  }

  @override
  String emberSettingsTheRuleSetServer(String statusCode) {
    return 'The rule-set server answered HTTP $statusCode.';
  }

  @override
  String get emberSettingsTheWarpPageOffers =>
      'The WARP page offers a Quick start button that registers both WARP slots, scans their endpoints and pins the winners in one go';

  @override
  String emberSettingsTheseSectionsCouldNot(String restoreOk, String value) {
    return '$restoreOk These sections could not be applied: $value.';
  }

  @override
  String get emberSettingsThisGroupConnectsIn =>
      'This group connects in list order — the first listed member that connects is used — and a running session moves back to an earlier member when it recovers';

  @override
  String get emberSettingsTlsFragmentationSingBox =>
      'TLS fragmentation (sing-box engine)';

  @override
  String get emberSettingsTodayu2019sProblemReport => 'Today’s problem report';

  @override
  String get emberSettingsTrafficChart => 'Traffic chart';

  @override
  String get emberSettingsTrafficGroups => 'Traffic & groups';

  @override
  String get emberSettingsTrafficHistory => 'Traffic history';

  @override
  String get emberSettingsTransferToAnotherDevice =>
      'Transfer to another device';

  @override
  String get emberSettingsTriesBeforeGivingUp =>
      'Tries before giving up and waiting for you';

  @override
  String get emberSettingsTunnelBridge => 'Tunnel bridge';

  @override
  String get emberSettingsTunnelMtu => 'Tunnel MTU';

  @override
  String get emberSettingsUdpNotice => 'UDP notice';

  @override
  String get emberSettingsUnnamedRule => 'Unnamed rule';

  @override
  String get emberSettingsUpdateChannel => 'Update channel';

  @override
  String get emberSettingsUseADifferentRouting =>
      'Use a different routing preset on Wi-Fi and on mobile data';

  @override
  String get emberSettingsUseAllPeersOf =>
      'Use all peers of a WireGuard config';

  @override
  String get emberSettingsUsedOnlyWhenThe =>
      'Used only when the main resolver fails';

  @override
  String get emberSettingsV4Only => 'V4 only';

  @override
  String get emberSettingsV6First => 'V6 first';

  @override
  String get emberSettingsV6Only => 'V6 only';

  @override
  String get emberSettingsVisualRuleBuilder => 'Visual rule builder';

  @override
  String get emberSettingsVisualRules => 'Visual rules';

  @override
  String get emberSettingsWaitBetweenTheDrop =>
      'Wait between the drop and the next try';

  @override
  String get emberSettingsWarmLatencyTest => 'Warm latency test';

  @override
  String get emberSettingsWarnWhenAnApp =>
      'Warn when an app is picked that cannot use the tunnel’s UDP';

  @override
  String get emberSettingsWarpDeepSearch => 'WARP deep search';

  @override
  String get emberSettingsWarpPerNetworkLearning => 'WARP per-network learning';

  @override
  String get emberSettingsWarpQuickStart => 'WARP quick start';

  @override
  String get emberSettingsWhatEachConfigMoved =>
      'What each config moved, by the hour';

  @override
  String get emberSettingsWhatNeverTravelsIn =>
      'What never travels in this backup: OpenVPN usernames and passwords (they stay in this device\'s own vault), your Mozilla account, pass and core settings, Aether identity and scan results, the Lantern server list, the selected OpenVPN profile, traffic history, the battery log and the GitHub token.';

  @override
  String get emberSettingsWhatTheOutsideWorld =>
      'What the outside world sees while you are connected';

  @override
  String get emberSettingsWhenAConfFile =>
      'When a .conf file has several peers, connect with every peer in it';

  @override
  String get emberSettingsWhenAMozillaSign =>
      'When a Mozilla sign-in is refused, offer signing in with the browser on the failure screen';

  @override
  String get emberSettingsWhenNothingHasProven =>
      'When nothing has proven itself on this network yet, a connect first races up to four connection methods (shapes and Lab candidates) through test cores and dials the first that answers and holds; Zapret and sidecar methods never race';

  @override
  String get emberSettingsWhichPacketsToSplit => 'Which packets to split';

  @override
  String get emberSettingsWhileOnADropped =>
      'While on, a dropped or failed tunnel blocks all traffic until it reconnects or you disconnect. This covers every engine: V2Ray/WARP, Psiphon, Lantern, OpenVPN, Mozilla, AmneziaWG and URnetwork.';

  @override
  String get emberSettingsWhitelistSniScan => 'Whitelist SNI scan';

  @override
  String get emberSettingsYourOwnJsonMerged =>
      'Your own JSON, merged into the tunnel config last. Maps merge, lists are added, other values replace. Applies at next connect.';

  @override
  String get emberSettingsYourOwnServeru2019sPsiphon =>
      'Your own server’s Psiphon exits, managed from its panel and reached through authenticated relays on the same box. Off: the app never contacts the panel.';

  @override
  String get emberSettingsYourSettingsFileCould =>
      'Your settings file could not be read';

  @override
  String get emberSettingsYourSettingsFileWas =>
      'Your settings file was damaged';

  @override
  String get emberShellAccount => 'Account';

  @override
  String get emberShellActiveConfig => 'ACTIVE CONFIG';

  @override
  String get emberShellAnActionQueuedBehind =>
      'An action queued behind the lock was skipped — the config you opened comes first.';

  @override
  String get emberShellBack => 'BACK';

  @override
  String get emberShellBestAvailable => 'Best Available';

  @override
  String get emberShellBootstrapFailed => 'Bootstrap failed';

  @override
  String get emberShellCancel => 'Cancel';

  @override
  String get emberShellConnectedNotAnswering => 'Connected — not answering';

  @override
  String emberShellConnectedVia(String value) {
    return 'Connected via $value';
  }

  @override
  String get emberShellEngineSwitchRestartsTunnel =>
      'Switching engines is a full restart — the current tunnel stops and the new engine connects from scratch.';

  @override
  String get emberShellConnectedViaLantern => 'Connected via Lantern';

  @override
  String get emberShellConnectedViaOpenvpn => 'Connected via OpenVPN';

  @override
  String get emberShellConnectedViaPsiphon => 'Connected via Psiphon';

  @override
  String get emberShellConnectedViaUrnetwork => 'Connected via URnetwork';

  @override
  String get emberShellCouldNotDownloadThat =>
      'Could not download that OpenVPN profile';

  @override
  String emberShellDataBudgetOfMb(String fmtBytes, String latDigits) {
    return 'Data budget: $fmtBytes of $latDigits MB used this session';
  }

  @override
  String get emberShellDataBudgetReachedDisconnecting =>
      'Data budget reached — disconnecting.';

  @override
  String get emberShellEmber => 'EMBER';

  @override
  String get emberShellEmergencyConnect => 'Emergency connect';

  @override
  String get emberShellEmergencyConnectNeedsEvery =>
      'Emergency connect needs every engine off — disconnect the running one first.';

  @override
  String emberShellExit(String regionName) {
    return 'EXIT • $regionName';
  }

  @override
  String emberShellExit2(String value) {
    return 'EXIT • $value';
  }

  @override
  String get emberShellExitIp => 'EXIT IP';

  @override
  String get emberShellExitRegion => 'EXIT REGION';

  @override
  String emberShellFallbackChainConnectedVia(String _engineLabel) {
    return 'Fallback chain: connected via $_engineLabel';
  }

  @override
  String get emberShellFallbackChainEveryEngine =>
      'Fallback chain: every engine failed on this network';

  @override
  String emberShellFallbackChainTryingOf(
    String _engineLabel,
    String latDigits,
    String latDigits2,
    String value,
  ) {
    return 'Fallback chain: trying $_engineLabel ($latDigits of $latDigits2) — $value';
  }

  @override
  String get emberShellHomeIran => 'HOME • IRAN';

  @override
  String get emberShellImportedProfile => 'Imported profile';

  @override
  String emberShellLastTestMs(String latDigits, String value) {
    return 'LAST TEST ${latDigits}ms • $value';
  }

  @override
  String emberShellLatencyMsMozilla(String latDigits) {
    return 'LATENCY ${latDigits}ms • MOZILLA';
  }

  @override
  String emberShellMasque(String value) {
    return 'MASQUE • $value';
  }

  @override
  String get emberShellMozillaPassRefreshedBefore =>
      'Mozilla pass refreshed before connecting — the stored pass was close to expiry.';

  @override
  String get emberShellNoEngineConnectedCheck =>
      'No engine connected — check your configs and the network.';

  @override
  String get emberShellNoInternetConnection => 'No internet connection';

  @override
  String get emberShellNoOtherServerIn => 'No other server in this group';

  @override
  String get emberShellNoPeerOfThis => 'No peer of this config carried traffic';

  @override
  String get emberShellNotConnected => 'Not connected';

  @override
  String get emberShellNotProtected => 'NOT PROTECTED';

  @override
  String get emberShellOk => 'OK';

  @override
  String get emberShellPause => 'Pause';

  @override
  String get emberShellPauseConnection => 'Pause connection';

  @override
  String get emberShellPauseFor15Minutes => 'Pause for 15 minutes';

  @override
  String get emberShellPauseFor1Hour => 'Pause for 1 hour';

  @override
  String get emberShellPauseFor30Minutes => 'Pause for 30 minutes';

  @override
  String get emberShellPauseFor5Minutes => 'Pause for 5 minutes';

  @override
  String emberShellPausedResumesIn(String _pauseCountdown) {
    return 'Paused · resumes in $_pauseCountdown';
  }

  @override
  String get emberShellPossibleInterference => 'Possible interference';

  @override
  String get emberShellResumeNow => 'Resume now';

  @override
  String get emberShellSelectAWireguardConfig =>
      'Select a WireGuard config first';

  @override
  String get emberShellServerSwitchingIsNot =>
      'Server switching is not available for this session';

  @override
  String get emberShellSshIsOffEnable =>
      'SSH is off — enable it in Settings to connect this profile.';

  @override
  String get emberShellSudokuIsOffEnable =>
      'Sudoku is off — enable it in Settings to connect this profile.';

  @override
  String get emberShellThatLinkIsNot =>
      'That link is not an OpenVPN profile link';

  @override
  String emberShellTheDataBudgetCannot(String value) {
    return 'The data budget cannot be measured on $value — the cap will not apply to this session.';
  }

  @override
  String get emberShellTheZapretDesyncProxy =>
      'The Zapret desync proxy could not start — this connection needs it (a DPI Lab strategy won on this network).';

  @override
  String get emberShellThisConfigIsQuarantined =>
      'This config is quarantined — restore it from the quarantine list in Settings to connect it again.';

  @override
  String get emberShellThisConfigUsesThe =>
      'This config uses the network gateway as its server address, but this network has no default gateway.';

  @override
  String get emberShellThisFailureLooksLike =>
      'This failure looks like blocking — another engine may pass.';

  @override
  String emberShellTryingPsiphonIsSkipped(String value) {
    return 'Trying $value…\nPsiphon is skipped — its connection work is parked.';
  }

  @override
  String emberShellUnknownMode(String mode) {
    return 'unknown mode $mode';
  }

  @override
  String get emberShellDisconnect => 'DISCONNECT';

  @override
  String get emberSettingsAnAutomaticReconnectReuses =>
      'An automatic reconnect reuses the tunnel interface instead of tearing it down and building a new one';

  @override
  String get emberSettingsDirectAll => 'Direct all';

  @override
  String get emberSettingsParallelMethodRacing => 'Parallel method racing';

  @override
  String get emberSettingsWarpAndMasqueConnects =>
      'WARP and MASQUE connects remember which parameters worked on each network and try them first there. Off: every connect starts from the stored settings, as before.';

  @override
  String get emberSettingsWhenAWarpOr =>
      'When a WARP or MASQUE search finds no working endpoint, offer a longer, deeper search. Off: a failed search just reports the failure.';

  @override
  String get emberSettingsWhenTheDownlinkStops =>
      'When the downlink stops moving, move the session to the next config in its group instead of only changing shape';

  @override
  String get emberSettingsDnsDoqSuffix =>
      ' • DoQ is local-egress: its queries leave the device directly, not through the tunnel';

  @override
  String get emberSettingsDnsCryptSuffix =>
      ' • DNSCrypt runs through the app\'s local dnscrypt-proxy (127.0.0.1:20530); its signed resolver list downloads on first use';

  @override
  String get emberSettingsDnsProviderSuffix =>
      ' • server names resolve through the provider DNS, never the local one';

  @override
  String emberSettingsDnsGroupPrefix(String members) {
    return ' → group: $members';
  }

  @override
  String emberSettingsSkippedRules(String count, String list) {
    return '\n\nSkipped $count rule(s):\n$list';
  }

  @override
  String get emberHomeAnUnderlayTunnel => 'an underlay tunnel';

  @override
  String emberHomeQualityLine(
    String value,
    String value2,
    String value3,
    String value4,
    String _cachedAgeSuffix,
  ) {
    return '$value · $value2 $value3 · $value4 — per ipwho.is$_cachedAgeSuffix';
  }

  @override
  String emberSettingsDamagedSkippedFull(
    String restoreOk,
    String skipped,
    String value,
    String value2,
    String value3,
  ) {
    return '$restoreOk $skipped damaged $value skipped.$value2$value3';
  }

  @override
  String get emberSettingsEntryWas => 'entry was';

  @override
  String get emberSettingsEntriesWere => 'entries were';

  @override
  String get emberSettingsOffSuffix => ' · off';

  @override
  String emberSettingsDownloadWithSize(String fmtBytes) {
    return 'Download ($fmtBytes)';
  }

  @override
  String get emberShellThisEngine => 'this engine';

  @override
  String emberSettingsSectionsNotApplied(String value) {
    return 'These sections could not be applied: $value.';
  }

  @override
  String get emberProfileEditor64HexCharactersPer =>
      '64 hex characters per pin, comma-separated for several — the server cert must match one';

  @override
  String get emberProfileEditorARequestByName =>
      'A request by name crossed this config — its DNS resolves inside the tunnel.';

  @override
  String get emberProfileEditorAWireguardConfigNeeds =>
      'A WireGuard config needs its private key, the peer public key and the peer endpoint.';

  @override
  String get emberProfileEditorAddressMode => 'Address mode';

  @override
  String get emberProfileEditorAddressTheCurrentNetwork =>
      'Address: the current network\'s gateway is used, with this profile\'s port below. Warning: if this profile has a SOCKS username and password, they will be sent to that gateway host — only use this mode on networks you trust.';

  @override
  String get emberProfileEditorAeadMethod => 'AEAD method';

  @override
  String get emberProfileEditorAllowUnencrypted => 'Allow unencrypted';

  @override
  String get emberProfileEditorAllowedIpsApplied => 'Allowed IPs (applied)';

  @override
  String get emberProfileEditorAlterId => 'Alter ID';

  @override
  String get emberProfileEditorAlterId0None => 'Alter ID (0 = none)';

  @override
  String get emberProfileEditorAnytlsConnectsThroughThe =>
      'AnyTLS connects through the sing-box engine built into the app.';

  @override
  String get emberProfileEditorAuthKey => 'Auth key';

  @override
  String get emberProfileEditorAuthorityEmptyServerName =>
      'Authority (empty = server name)';

  @override
  String get emberProfileEditorBbrAggressive => 'BBR — Aggressive';

  @override
  String get emberProfileEditorBbrConservative => 'BBR — Conservative';

  @override
  String get emberProfileEditorBbrStandard => 'BBR — Standard';

  @override
  String get emberProfileEditorCertificateCheckCannotBe =>
      'Certificate check cannot be skipped — the core removed that option. To trust a specific certificate, set its SHA-256 pin above.';

  @override
  String get emberProfileEditorCertificatePinMustBe =>
      'Certificate pin must be one or more SHA-256 hashes (64 hex characters each, comma-separated for several) — fix it or clear the field.';

  @override
  String get emberProfileEditorCertificatePinSha256 =>
      'Certificate pin (SHA-256; empty = off)';

  @override
  String get emberProfileEditorCheckDns => 'Check DNS';

  @override
  String get emberProfileEditorCipherAutoDefault => 'Cipher (auto = default)';

  @override
  String get emberProfileEditorCipherSuites => 'Cipher suites';

  @override
  String get emberProfileEditorCipherSuitesIanaNames =>
      'Cipher suites (IANA names, colon-separated)';

  @override
  String get emberProfileEditorConfigValidationUnavailable =>
      'config validation unavailable';

  @override
  String get emberProfileEditorCongestionControl => 'Congestion control';

  @override
  String get emberProfileEditorConnectedViaThisNode =>
      'Connected via this node';

  @override
  String emberProfileEditorCoreRejectedTheShaped(String rejection) {
    return 'Core rejected the shaped config: $rejection';
  }

  @override
  String get emberProfileEditorCustomTableAdvanced => 'Custom table (advanced)';

  @override
  String get emberProfileEditorDefaultBbrStandard => 'Default (BBR standard)';

  @override
  String get emberProfileEditorDefaultChacha20Poly1305 =>
      'Default (chacha20-poly1305)';

  @override
  String get emberProfileEditorDefaultLegacy => 'Default (legacy)';

  @override
  String get emberProfileEditorDefaultOn => 'Default (on)';

  @override
  String get emberProfileEditorDefaultPreferEntropy =>
      'Default (prefer_entropy)';

  @override
  String get emberProfileEditorDialModeAppendsOne =>
      'Dial mode appends one urgent byte per leading write (oob.<byte>,…; “_” leaves that write untouched). Both fields are checked by the core before they can be saved.';

  @override
  String get emberProfileEditorDialModeExactText => 'Dial mode (exact text)';

  @override
  String get emberProfileEditorDnsServers => 'DNS servers';

  @override
  String get emberProfileEditorDnsStoredWithThe =>
      'DNS (stored with the config)';

  @override
  String get emberProfileEditorDownloadSpeed => 'Download speed';

  @override
  String get emberProfileEditorEchConfigListFrom =>
      'ECH config list (from the link’s ech parameter)';

  @override
  String get emberProfileEditorEchConfigListHides =>
      'ECH config list (hides the SNI; empty = off)';

  @override
  String get emberProfileEditorEchEncryptedClienthello =>
      'ECH (encrypted ClientHello)';

  @override
  String get emberProfileEditorEffectiveJson => 'Effective JSON';

  @override
  String get emberProfileEditorEmptyUsernameAndPassword =>
      'Empty username and password = no authentication.';

  @override
  String get emberProfileEditorExceptionJ1J3Are =>
      'Exception: J1–J3 are NOT applied — this engine does not support them. They are kept in the profile and written back on export (other clients can use them), but a profile whose only AmneziaWG values are J1–J3 connects as plain WireGuard.';

  @override
  String get emberProfileEditorFallbackEndpointsHostPort =>
      'Fallback endpoints (host:port, comma-separated)';

  @override
  String get emberProfileEditorFinalmaskJson => 'Finalmask (JSON)';

  @override
  String get emberProfileEditorFinalmaskTransportsMkcp =>
      'FinalMask transports (mKCP)';

  @override
  String get emberProfileEditorFingerprintUtls => 'Fingerprint (uTLS)';

  @override
  String get emberProfileEditorFixedAddress => 'Fixed address';

  @override
  String get emberProfileEditorFromThisConfigu2019sGenerated =>
      'From this config’s generated core config — what the core will use, in order.';

  @override
  String get emberProfileEditorH1InitPacketMagic =>
      'H1 — init packet magic header';

  @override
  String get emberProfileEditorH2ResponsePacketMagic =>
      'H2 — response packet magic header';

  @override
  String get emberProfileEditorH3UnderloadPacketMagic =>
      'H3 — underload packet magic header';

  @override
  String get emberProfileEditorH4TransportPacketMagic =>
      'H4 — transport packet magic header';

  @override
  String get emberProfileEditorHostKeyPinSha256 => 'Host key pin (SHA256:…)';

  @override
  String get emberProfileEditorHowTheQuicHandshake =>
      'How the QUIC handshake shares the link. Conservative is steadier on lossy mobile data; aggressive pushes harder on clean links; Reno is the plain transport default.';

  @override
  String get emberProfileEditorHttpCamouflage => 'HTTP camouflage';

  @override
  String get emberProfileEditorHttpMask => 'HTTP mask';

  @override
  String get emberProfileEditorI1SignaturePacketBefore =>
      'I1 — signature packet before the handshake';

  @override
  String get emberProfileEditorI2SignaturePacketResponse =>
      'I2 — signature packet (response side)';

  @override
  String get emberProfileEditorI3SignaturePacketUnderload =>
      'I3 — signature packet (underload)';

  @override
  String get emberProfileEditorI4SignaturePacketTransport =>
      'I4 — signature packet (transport)';

  @override
  String get emberProfileEditorI5SignaturePacketExtra =>
      'I5 — signature packet (extra)';

  @override
  String emberProfileEditorIsRequired(String label) {
    return '$label is required.';
  }

  @override
  String get emberProfileEditorJ1ControlledJunkPacket =>
      'J1 — controlled junk packet';

  @override
  String get emberProfileEditorJ2ControlledJunkPacket =>
      'J2 — controlled junk packet';

  @override
  String get emberProfileEditorJ3ControlledJunkPacket =>
      'J3 — controlled junk packet';

  @override
  String get emberProfileEditorJcJunkPacketsBefore =>
      'Jc — junk packets before the handshake';

  @override
  String get emberProfileEditorJmaxLargestJunkPacket =>
      'Jmax — largest junk packet (bytes)';

  @override
  String get emberProfileEditorJminSmallestJunkPacket =>
      'Jmin — smallest junk packet (bytes)';

  @override
  String get emberProfileEditorKeyPassphrase => 'Key passphrase';

  @override
  String get emberProfileEditorKeyPasswordOrKeypair =>
      'Key (password or keypair)';

  @override
  String get emberProfileEditorLeaveSniEmptyTo =>
      'Leave SNI empty to use the server address. The connection is HTTPS-shaped by design.';

  @override
  String get emberProfileEditorMaskHost => 'Mask host';

  @override
  String get emberProfileEditorMaskMode => 'Mask mode';

  @override
  String get emberProfileEditorMaskPathRoot => 'Mask path root';

  @override
  String get emberProfileEditorMergePreset => 'Merge preset';

  @override
  String get emberProfileEditorMixedCaseSni => 'Mixed-case SNI';

  @override
  String get emberProfileEditorMlkem768x25519plusNative0rttFrom =>
      'mlkem768x25519plus.native.0rtt.… — from the link; empty = none';

  @override
  String emberProfileEditorMustBeAWhole(String label) {
    return '$label must be a whole number.';
  }

  @override
  String emberProfileEditorMustBeBetweenAnd(
    String label,
    String min,
    String max,
  ) {
    return '$label must be between $min and $max.';
  }

  @override
  String get emberProfileEditorMuxThisConfig => 'Mux (this config)';

  @override
  String get emberProfileEditorNaiveproxyViaSingBox =>
      'NaiveProxy (via sing-box)';

  @override
  String get emberProfileEditorNetworkGateway => 'Network gateway';

  @override
  String get emberProfileEditorNoEncryptionThisConnection =>
      'No encryption: this connection is visible to the network — anyone on the path can read it. The patched core accepts such profiles only because some servers still use them.';

  @override
  String get emberProfileEditorNoServerIsNeeded =>
      'No server is needed: the key joins this device to your tailnet, and the tunnel exits through the exit node you pick in Tailscale. The key is stored with the profile.';

  @override
  String get emberProfileEditorNoneInTheGenerated =>
      'None in the generated config.';

  @override
  String get emberProfileEditorNotTested => 'Not tested';

  @override
  String get emberProfileEditorObfsHost => 'Obfs host';

  @override
  String get emberProfileEditorOffForThisConfig => 'Off for this config';

  @override
  String get emberProfileEditorOnForThisConfig => 'On for this config';

  @override
  String get emberProfileEditorOpenconnectViaSingBox =>
      'OpenConnect (via sing-box)';

  @override
  String get emberProfileEditorPacketUp => 'Packet up';

  @override
  String get emberProfileEditorPaddingMaxEmpty30 => 'Padding max (empty = 30)';

  @override
  String get emberProfileEditorPaddingMinEmpty10 => 'Padding min (empty = 10)';

  @override
  String get emberProfileEditorPatchedCore => 'Patched core';

  @override
  String emberProfileEditorPerServerPingThrough(
    String value,
    String two,
    String two2,
    String two3,
    String two4,
  ) {
    return 'Per-server ping through this config · tested $value-$two-$two2 $two3:$two4';
  }

  @override
  String get emberProfileEditorPinCurrentCertificate =>
      'PIN CURRENT CERTIFICATE';

  @override
  String get emberProfileEditorPortMustBeBetween =>
      'Port must be between 1 and 65535.';

  @override
  String get emberProfileEditorPqVerifyKeyPqv =>
      'PQ verify key (pqv; empty = off)';

  @override
  String get emberProfileEditorPrivateKeyPem => 'Private key (PEM)';

  @override
  String get emberProfileEditorPureDownlink => 'Pure downlink';

  @override
  String get emberProfileEditorQuicKey => 'QUIC key';

  @override
  String get emberProfileEditorQuicSecurityNoneAes =>
      'QUIC security (none / aes-128-gcm / chacha20-poly1305)';

  @override
  String get emberProfileEditorRunSpeedTest => 'Run speed test';

  @override
  String get emberProfileEditorS1HandshakeInitPadding =>
      'S1 — handshake init padding (bytes)';

  @override
  String get emberProfileEditorS2HandshakeResponsePadding =>
      'S2 — handshake response padding (bytes)';

  @override
  String get emberProfileEditorS3CookieReplyPadding =>
      'S3 — cookie reply padding (bytes)';

  @override
  String get emberProfileEditorS4DataPacketPadding =>
      'S4 — data packet padding (bytes)';

  @override
  String get emberProfileEditorSaveTheNodeTo => 'Save the node to connect it';

  @override
  String get emberProfileEditorSelectedNotConnected =>
      'Selected — not connected';

  @override
  String get emberProfileEditorServedByTheBundled =>
      'Served by the bundled Mieru client. The username and password are in the basic section above.';

  @override
  String get emberProfileEditorServedByTheBundled2 =>
      'Served by the bundled Sudoku engine (Hiddify\'s sing-box fork) when the Sudoku switch in Settings is on. The key is in the basic section above.';

  @override
  String emberProfileEditorServerNameYourLabel(String name) {
    return 'Server name: $name — your label survives subscription refreshes.';
  }

  @override
  String get emberProfileEditorShapedConfigsAreChecked =>
      'Shaped configs are checked by the core before they can be saved.';

  @override
  String get emberProfileEditorShareAsQrLink => 'Share as QR / link';

  @override
  String get emberProfileEditorSnellVersion => 'Snell version';

  @override
  String get emberProfileEditorSnellViaSingBox => 'Snell (via sing-box)';

  @override
  String get emberProfileEditorSshTunnelsTcpOnly =>
      'SSH tunnels TCP only — UDP traffic is not carried. A password or a private key is required; the host key pin is optional but recommended.';

  @override
  String get emberProfileEditorSshViaSingBox => 'SSH (via sing-box)';

  @override
  String get emberProfileEditorStreamOne => 'Stream one';

  @override
  String get emberProfileEditorStreamUp => 'Stream up';

  @override
  String get emberProfileEditorTableType => 'Table type';

  @override
  String get emberProfileEditorTailscaleViaSingBox =>
      'Tailscale (via sing-box)';

  @override
  String get emberProfileEditorTcpHeaderType => 'TCP header type';

  @override
  String get emberProfileEditorTcpNoisePackets => 'TCP noise packets';

  @override
  String get emberProfileEditorTestDns => 'Test DNS';

  @override
  String get emberProfileEditorTestThisNode => 'Test this node';

  @override
  String emberProfileEditorTheCheckDidNot(String error) {
    return 'The check did not complete: $error';
  }

  @override
  String get emberProfileEditorTheCheckSendsOne =>
      'The check sends one request by name through a test core of this config. The full leak test for the connected config is in Settings.';

  @override
  String get emberProfileEditorTheCoreRejectedThis =>
      'The core rejected this config — the shaping details are in the diagnostics log.';

  @override
  String get emberProfileEditorTheDnsAboveTravels =>
      'The DNS above travels with this config; the tunnel itself uses the DNS from Settings.';

  @override
  String get emberProfileEditorTheFinalmaskMustBe =>
      'The finalmask must be a JSON object.';

  @override
  String get emberProfileEditorTheServerAndPort =>
      'The server and port are in the basic section above, with the username and password. AnyConnect / ocserv servers are the usual targets.';

  @override
  String get emberProfileEditorTheServerDidNot =>
      'The server did not present a certificate — check the address and port.';

  @override
  String get emberProfileEditorTheseShapeTheWireguard =>
      'These shape the WireGuard handshake so it does not match the plain protocol signature. They are applied by the AmneziaWG engine on connect and written back on export. The server must be an AmneziaWG server with matching values — against a plain WireGuard server, leave them empty; if the obfuscated tunnel cannot reach the server, Ember falls back to plain WireGuard.';

  @override
  String get emberProfileEditorThisPluginIsNot =>
      'This plugin is not applied — the core has no plugin support. The profile connects without it.';

  @override
  String get emberProfileEditorThisProfileHasNo =>
      'This profile has no encryption. Turn on “Allow unencrypted” in the Security section to save it.';

  @override
  String get emberProfileEditorTlsFragmentation => 'TLS fragmentation';

  @override
  String get emberProfileEditorTlsShapingNeedsSecurity =>
      'TLS shaping needs security set to TLS. TCP noise below works with any security.';

  @override
  String get emberProfileEditorTuicConnectsThroughThe =>
      'TUIC connects through the sing-box engine built into the app.';

  @override
  String get emberProfileEditorUnfilterSniShape => 'Unfilter SNI shape';

  @override
  String get emberProfileEditorUploadSpeed => 'Upload speed';

  @override
  String get emberProfileEditorUseTheGlobalSetting => 'Use the global setting';

  @override
  String get emberProfileEditorVersion4IsWhat =>
      'Version 4 is what the bundled engine accepts; version 5 is refused by it.';

  @override
  String get emberProfileEditorVlessEncryptionMlkem768Empty =>
      'VLESS encryption (mlkem768…; empty = none)';

  @override
  String get emberProfileEditorVlessEncryptionMustLook =>
      'VLESS encryption must look like mlkem768x25519plus.native.0rtt.… — fix it or clear the field.';

  @override
  String get emberProfileEditorXdnsNeedsADomain =>
      'XDNS needs a domain whose NS records point at an XDNS-capable server. XICMP is experimental: many kernels and carriers drop echo payloads, so a profile can pass every check and still carry nothing — if it connects but nothing loads, turn it off.';

  @override
  String get emberProfileEditorXdnsResolverHostOr =>
      'XDNS resolver (host or host:port)';

  @override
  String get emberProfileEditorXdnsTunnelDomain => 'XDNS tunnel domain';

  @override
  String get emberProfileEditorXhttpMode => 'XHTTP mode';

  @override
  String get emberProfileEditorXicmpDatagramMode => 'XICMP datagram mode';

  @override
  String get emberProfileEditorYourOwnLabelFor =>
      'Your own label for this config — it survives subscription refreshes. The server name stays on the share link.';

  @override
  String get emberProfileRow1Day => '1 day';

  @override
  String get emberProfileRow1Hour => '1 hour';

  @override
  String get emberProfileRow1Week => '1 week';

  @override
  String get emberProfileRow30Days => '30 days';

  @override
  String get emberProfileRowActive => 'ACTIVE';

  @override
  String get emberProfileRowAddToFavorites => 'Add to favorites';

  @override
  String get emberProfileRowCheckServices => 'Check services';

  @override
  String get emberProfileRowConfigName => 'Config name';

  @override
  String get emberProfileRowCopyLink => 'Copy link';

  @override
  String get emberProfileRowCopyProtectedLinku2026 => 'Copy protected link…';

  @override
  String get emberProfileRowDeleteProfile => 'Delete profile?';

  @override
  String emberProfileRowDeleteThisCannotBe(String displayName) {
    return 'Delete \"$displayName\"? This cannot be undone. If it is connected, it is disconnected first.';
  }

  @override
  String get emberProfileRowDisconnect => 'Disconnect';

  @override
  String emberProfileRowDown(
    String speedTest,
    String value,
    String fmtRate,
    String value2,
  ) {
    return '$speedTest: ${value}Down $fmtRate$value2';
  }

  @override
  String get emberProfileRowExpiresIn => 'Expires in';

  @override
  String emberProfileRowLastSpeedTest(String fmtRate) {
    return 'Last speed test $fmtRate';
  }

  @override
  String get emberProfileRowNotSecure => 'Not secure';

  @override
  String emberProfileRowNotSecureThisIs(String insecureProxyReason) {
    return 'Not secure — this is $insecureProxyReason. Anyone on the network path can read the traffic through it.';
  }

  @override
  String get emberProfileRowProtectedLink => 'Protected link';

  @override
  String get emberProfileRowProtectedLinkCopiedIt =>
      'Protected link copied — it clears itself in a minute.';

  @override
  String get emberProfileRowRemoveFromFavorites => 'Remove from favorites';

  @override
  String get emberProfileRowRename => 'Rename';

  @override
  String get emberProfileRowRenameConfig => 'Rename config';

  @override
  String get emberProfileRowRenameu2026 => 'Rename…';

  @override
  String get emberProfileRowSandboxTest => 'Sandbox test';

  @override
  String get emberProfileRowSidecarBusy => 'Sidecar busy';

  @override
  String emberProfileRowSpeedTestDownUp(String fmtRate, String fmtRate2) {
    return 'Speed test Down $fmtRate · Up $fmtRate2';
  }

  @override
  String get emberProfileRowTcpConnectFailed => 'TCP connect failed';

  @override
  String get emberProfileRowTcpConnectFailedThe =>
      'TCP connect failed — the endpoint did not answer.';

  @override
  String emberProfileRowTcpConnectMs(String latDigits) {
    return 'TCP connect $latDigits ms';
  }

  @override
  String emberProfileRowTcpConnectMs2(String latDigits) {
    return 'TCP connect: $latDigits ms';
  }

  @override
  String get emberProfileRowTcpPing => 'TCP ping';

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
      'The link is encrypted with this password and carries an expiry. Share the password separately.';

  @override
  String get emberProfileRowTheTunnelDidNot =>
      'The tunnel did not start — check the core logs';

  @override
  String get emberProfileRowUnknown => 'Unknown';

  @override
  String emberProfileRowWarmMs(String latDigits) {
    return 'warm ${latDigits}ms';
  }

  @override
  String get emberServers1SubscriptionCouldNot =>
      '1 subscription could not refresh automatically — its list may be out of date.';

  @override
  String get emberServersAdd => 'Add';

  @override
  String get emberServersAllConfigs => 'All configs';

  @override
  String get emberServersByCountry => 'By country';

  @override
  String get emberServersCfCleanIp => 'CF clean IP';

  @override
  String get emberServersCheckingTlsHandshakes => 'Checking TLS handshakes';

  @override
  String get emberServersClearSearch => 'Clear search';

  @override
  String get emberServersClearSelection => 'Clear selection';

  @override
  String get emberServersCloudflareEndpoints => 'Cloudflare endpoints';

  @override
  String get emberServersConfigsFromASubscription =>
      'Configs from a subscription can come back on its next refresh; hand-added configs are gone for good.';

  @override
  String get emberServersCouldNotLoadLocations => 'Could not load locations.';

  @override
  String get emberServersDelete => 'Delete';

  @override
  String emberServersDeleteConfigs(String length) {
    return 'Delete $length configs?';
  }

  @override
  String get emberServersEveryConfigWhoseLast =>
      'Every config whose last delay test failed will be removed. Configs that were never tested stay.';

  @override
  String get emberServersFailed => 'Failed';

  @override
  String get emberServersKeepFastestN => 'Keep fastest N…';

  @override
  String get emberServersKeepOnlyWorking => 'Keep only working?';

  @override
  String get emberServersKeepWorkingOnly => 'Keep working only';

  @override
  String get emberServersMozillaLocations => 'Mozilla Locations';

  @override
  String get emberServersNoConfigsMatchThe => 'No configs match the search.';

  @override
  String get emberServersNothingToRemove => 'Nothing to remove';

  @override
  String get emberServersPingSweepAllConfigs => 'Ping sweep — all configs';

  @override
  String emberServersPingSweepTestedAnswered(
    String tested,
    String answered,
    String cut,
  ) {
    return 'Ping sweep: $tested tested · $answered answered · $cut cut to quarantine';
  }

  @override
  String get emberServersPingThisGroup => 'Ping this group';

  @override
  String get emberServersProbingEndpoints => 'Probing endpoints';

  @override
  String get emberServersQrScan => 'QR Scan';

  @override
  String emberServersRecentlyDeleted(String latDigits) {
    return 'Recently deleted ($latDigits)';
  }

  @override
  String get emberServersRemoveFailed => 'Remove failed';

  @override
  String emberServersRemovedFailedConfig(String latDigits, String value) {
    return 'Removed $latDigits failed config$value';
  }

  @override
  String emberServersRemovedSlowerConfig(String latDigits, String value) {
    return 'Removed $latDigits slower config$value';
  }

  @override
  String emberServersSelected(String latDigits) {
    return '$latDigits selected';
  }

  @override
  String get emberServersShownConfigs => 'Shown configs';

  @override
  String get emberServersStar => 'Star';

  @override
  String get emberServersStopPing => 'Stop ping';

  @override
  String get emberServersStoppingPreviousScanTapAgain =>
      'Stopping the previous scan — tap again to ping';

  @override
  String emberServersSubscriptionsCouldNotRefresh(String failing) {
    return '$failing subscriptions could not refresh automatically — their lists may be out of date.';
  }

  @override
  String get emberServersTest => 'Test';

  @override
  String get emberServersTestingTunnels => 'Testing tunnels';

  @override
  String emberServersTheLocationDidNot(String value) {
    return 'The location did not change: $value';
  }

  @override
  String get emberServersTheSelectedConfigsAre =>
      'The selected configs are removed. A config that is connected is disconnected first.';

  @override
  String get emberServersUnknownExit => 'Unknown exit';

  @override
  String get emberServersV2ray => 'V2Ray';

  @override
  String emberServersWorkingCount(String base, String latDigits) {
    return '$base · $latDigits working';
  }

  @override
  String emberProfileRowUpRate(String fmtRate) {
    return ' · Up $fmtRate';
  }

  @override
  String get emberLanternPagesAddYourLanternServer => 'Add your Lantern server';

  @override
  String get emberLanternPagesDeleteTheSavedLantern =>
      'Delete the saved Lantern logs?';

  @override
  String get emberLanternPagesLantern => 'Lantern';

  @override
  String get emberLanternPagesLanternChoosesTheFastest =>
      'Lantern chooses the fastest exit itself.';

  @override
  String get emberLanternPagesLanternLogs => 'Lantern logs';

  @override
  String get emberLanternPagesLanternSendsTheServices =>
      'Lantern sends the services on its own list direct, outside the tunnel.';

  @override
  String get emberLanternPagesNoAccountLanternConnects =>
      'No account — Lantern connects anonymously.';

  @override
  String get emberLanternPagesNoListCachedYet => 'No list cached yet.';

  @override
  String get emberLanternPagesNoServerKeyYet =>
      'No server key yet — paste the lantern:// link your server manager prints.';

  @override
  String get emberLanternPagesNoServerListYet =>
      'No server list yet — the core fetches one when it connects, or fetch it now.';

  @override
  String get emberLanternPagesNotConnected => 'NOT CONNECTED';

  @override
  String get emberLanternPagesPasteKey => 'Paste key';

  @override
  String get emberLanternPagesPasteTheLanternKey =>
      'Paste the lantern:// key your server manager prints. It is registered with the Lantern core as your private server — not added to the V2Ray configs.';

  @override
  String get emberLanternPagesPrivateServer => 'PRIVATE SERVER';

  @override
  String get emberLanternPagesRefreshList => 'Refresh list';

  @override
  String get emberLanternPagesRemoveKey => 'Remove key';

  @override
  String get emberLanternPagesReplaceKey => 'Replace key';

  @override
  String get emberLanternPagesSaveKey => 'Save key';

  @override
  String get emberLanternPagesServerKeySaved => 'Server key saved.';

  @override
  String get emberLanternPagesServerList => 'Server list';

  @override
  String emberLanternPagesServerListUpdatedServers(String latDigits) {
    return 'Server list updated — $latDigits servers';
  }

  @override
  String get emberLanternPagesServerMode => 'Server mode';

  @override
  String emberLanternPagesServers(String latDigits) {
    return 'Servers: $latDigits';
  }

  @override
  String emberLanternPagesServersCached(String latDigits) {
    return '$latDigits servers cached.';
  }

  @override
  String emberLanternPagesServersInTheCurrent(String latDigits) {
    return '$latDigits servers in the current list';
  }

  @override
  String emberLanternPagesServersInTheCurrent2(String latDigits) {
    return '$latDigits servers in the current list. Automatic lets the core pick the fastest exit; picking a server pins the connection to it — while connected the switch happens right away, while disconnected the pick applies at the next connect.';
  }

  @override
  String get emberLanternPagesSmartRouting => 'Smart routing';

  @override
  String get emberLanternPagesThatTextCarriesNo =>
      'That text carries no lantern:// private-server key.';

  @override
  String get emberLanternPagesTheCoreChoosesThe =>
      'The core chooses the fastest exit';

  @override
  String get emberLanternPagesTheEngineReportedAn =>
      'The engine reported an error — the detail is in the engine logs.';

  @override
  String get emberLanternPagesTheLanternCoreIs =>
      'The Lantern core is not included in this build (it ships for arm64 phones).';

  @override
  String get emberLanternPagesTheLanternEngineFailed =>
      'The Lantern engine failed to start';

  @override
  String get emberLanternPagesTheListHasNot =>
      'The list has not arrived yet — try again in a moment';

  @override
  String get emberLanternPagesYourOwnServerIn =>
      'Your own server — in Private mode it is registered with the Lantern core itself before connecting, and the connection is pinned to it. Its country shows here after the first registration.';

  @override
  String emberLanternPagesYourOwnServerRegistered(String privateName) {
    return 'Your own server ($privateName) — registered with the Lantern core itself in Private mode, and the connection is pinned to it: this server, or no connection.';
  }

  @override
  String get emberMozillaBootstrapBootstrapFailed => 'Bootstrap failed.';

  @override
  String emberMozillaBootstrapBootstrapVia(String donorName) {
    return 'Bootstrap via $donorName…';
  }

  @override
  String get emberMozillaBootstrapBootstrapVia2 => 'Bootstrap via';

  @override
  String get emberMozillaBootstrapBootstrapViaCloudflareRelay =>
      'Bootstrap via Cloudflare relay on next connect';

  @override
  String emberMozillaBootstrapBootstrapViaCouldNot(String donorName) {
    return 'Bootstrap via $donorName could not start.';
  }

  @override
  String emberMozillaBootstrapBootstrapViaFailed(String donorName) {
    return 'Bootstrap via $donorName failed.';
  }

  @override
  String emberMozillaBootstrapBootstrapViaOnNext(String donorName) {
    return 'Bootstrap via $donorName on next connect';
  }

  @override
  String emberMozillaBootstrapBootstrapViaTimedOut(String donorName) {
    return 'Bootstrap via $donorName timed out — the donor did not come up.';
  }

  @override
  String get emberMozillaBootstrapCloudflareRelay => 'Cloudflare relay';

  @override
  String get emberMozillaBootstrapControlPlaneRelay => 'Control-plane relay';

  @override
  String get emberMozillaBootstrapKeySavedTypeTo =>
      'Key saved — type to replace it';

  @override
  String get emberMozillaBootstrapNoV2rayConfigIs =>
      'No V2Ray config is selected to bootstrap through.';

  @override
  String get emberMozillaBootstrapOnlyMozillaSignIn =>
      'Only Mozilla sign-in and pass requests cross the relay — never tunnel traffic.';

  @override
  String get emberMozillaBootstrapPassReady => 'Pass ready';

  @override
  String get emberMozillaBootstrapPassReadyU2014Mozilla =>
      'Pass ready — Mozilla can connect directly now.';

  @override
  String get emberMozillaBootstrapPrepareNow => 'Prepare now';

  @override
  String get emberMozillaBootstrapRelayBaseUrl => 'Relay base URL';

  @override
  String get emberMozillaBootstrapRelayKey => 'Relay key';

  @override
  String get emberMozillaBootstrapRelaySaved => 'Relay saved.';

  @override
  String get emberMozillaBootstrapSaveRelay => 'Save relay';

  @override
  String get emberMozillaBootstrapTheRelayCouldNot =>
      'The relay could not be saved — check the URL and key.';

  @override
  String get emberMozillaBootstrapTheRelayKeySecret =>
      'The RELAY_KEY secret of your Worker';

  @override
  String get emberMozillaBootstrapApiRelaySub =>
      'Route Mozilla sign-in requests through the saved relay when the direct path is blocked.';

  @override
  String get emberMozillaBootstrapApiRelayToggle =>
      'Use the relay for control-plane requests';

  @override
  String get emberMozillaBootstrapCopyReport => 'Copy report';

  @override
  String get emberMozillaBootstrapRelayTestCoreUnreachable =>
      'The core could not be reached.';

  @override
  String get emberMozillaBootstrapRelayTestFailed => 'Relay test failed';

  @override
  String get emberMozillaBootstrapRelayTestPassed => 'Relay test passed';

  @override
  String get emberMozillaBootstrapReportCopied => 'Report copied';

  @override
  String get emberMozillaBootstrapSharedRelay => 'Shared relay';

  @override
  String get emberMozillaBootstrapSharedRelayCouldNot =>
      'The shared relay could not be turned on.';

  @override
  String get emberMozillaBootstrapSharedRelaySub =>
      'Use the shared Guardian relay pool when Mozilla is blocked. No relay list is configured yet.';

  @override
  String get emberMozillaBootstrapSharedRelayNoHost =>
      'Shared relay: no relay host configured — the pool has no nodes yet.';

  @override
  String get emberMozillaBootstrapSharedRelayToggle => 'Shared Guardian relay';

  @override
  String get emberMozillaBootstrapTestRelay => 'Test relay';

  @override
  String get emberMozillaBootstrapTesting => 'Testing…';

  @override
  String get emberMozillaBootstrapWarpBackup =>
      'WARP backup when Mozilla fails';

  @override
  String get emberMozillaBootstrapWarpBackupFailed =>
      'Mozilla failed, and the WARP backup failed too.';

  @override
  String get emberMozillaBootstrapWarpBackupOn =>
      'Mozilla failed — connected via WARP';

  @override
  String get emberMozillaBootstrapWarpBackupSub =>
      'If Mozilla fails to connect, connect with WARP instead. Off by default.';

  @override
  String get emberMozillaBootstrapWhenMozillaIsBlocked =>
      'When Mozilla is blocked in this region (HTTP 451), one sign-in handoff through another route fetches the pass Mozilla needs; the tunnel itself always connects directly.';

  @override
  String get emberOpenvpnPagesAuthFailed => 'auth failed';

  @override
  String get emberOpenvpnPagesAuthenticationFailed => 'authentication failed';

  @override
  String get emberOpenvpnPagesChange => 'Change';

  @override
  String get emberOpenvpnPagesClearLogs => 'Clear logs';

  @override
  String get emberOpenvpnPagesClearLogs2 => 'Clear logs?';

  @override
  String get emberOpenvpnPagesCouldNotSaveThe =>
      'Could not save the credentials on this device';

  @override
  String get emberOpenvpnPagesCouldNotSaveThe2 =>
      'Could not save the credentials';

  @override
  String get emberOpenvpnPagesCredentialsAreKeptIn =>
      'Credentials are kept in the system keystore and never leave the device.';

  @override
  String emberOpenvpnPagesCredentialsSavedFor(String name) {
    return 'Credentials saved for $name';
  }

  @override
  String get emberOpenvpnPagesCredentialsSavedOnThis =>
      'Credentials saved on this device (keystore).';

  @override
  String get emberOpenvpnPagesDeleteProfile => 'Delete profile';

  @override
  String get emberOpenvpnPagesDeleteTheSavedOpenvpn =>
      'Delete the saved OpenVPN logs?';

  @override
  String emberOpenvpnPagesDeleteThisCannotBe(String name) {
    return 'Delete \"$name\"? This cannot be undone. If it is connected, it is disconnected first.';
  }

  @override
  String get emberOpenvpnPagesEngineLog => 'Engine log';

  @override
  String get emberOpenvpnPagesEngineLogLastLines => 'Engine log (last lines)';

  @override
  String emberOpenvpnPagesExit(String exitLine) {
    return 'Exit: $exitLine';
  }

  @override
  String get emberOpenvpnPagesImportAOvpnFile =>
      'Import a .ovpn file from storage, or paste one. The profile lands in this engine’s list, selected and ready to connect.';

  @override
  String emberOpenvpnPagesImportFailed(
    String ovpnImportErrorText,
    String ovpnImportErrorText2,
  ) {
    return 'Import failed — $ovpnImportErrorText$ovpnImportErrorText2';
  }

  @override
  String get emberOpenvpnPagesImportPaste => 'Import paste';

  @override
  String emberOpenvpnPagesImported(String name) {
    return 'Imported $name';
  }

  @override
  String emberOpenvpnPagesImportedProfileS(String latDigits) {
    return '$latDigits imported profile(s)';
  }

  @override
  String emberOpenvpnPagesImportedProfileSOpenvpn(String latDigits) {
    return '$latDigits imported profile(s). OpenVPN is a plain client — import your own .ovpn files in the Servers tab.';
  }

  @override
  String get emberOpenvpnPagesIpv6IsNotCaptured =>
      'IPv6 is not captured by this session — IPv6 traffic stays outside the tunnel and keeps your current IP address.';

  @override
  String emberOpenvpnPagesItStoppedAtStage(String lastStage) {
    return 'It stopped at stage \"$lastStage\" with no clean shutdown — the full trail is in the engine log.';
  }

  @override
  String get emberOpenvpnPagesKillSwitchHoldingThe =>
      'Kill switch holding: the session dropped, and its tunnel is being held so traffic stays blocked instead of going direct. Reconnect or disconnect to clear it.';

  @override
  String get emberOpenvpnPagesLastSessionEndedUnexpectedly =>
      'Last session ended unexpectedly';

  @override
  String emberOpenvpnPagesLastSessionStage(String lastStage, String value) {
    return 'Last session stage: $lastStage$value';
  }

  @override
  String get emberOpenvpnPagesMeasureLatency => 'Measure latency';

  @override
  String get emberOpenvpnPagesNoProfileMatchesThe =>
      'No profile matches the search.';

  @override
  String get emberOpenvpnPagesNoProfileSelected => 'No profile selected.';

  @override
  String get emberOpenvpnPagesNoProfilesYetImport =>
      'No profiles yet — import a .ovpn file to get started.';

  @override
  String get emberOpenvpnPagesNoSavedCredentialsFor =>
      'No saved credentials for this profile.';

  @override
  String emberOpenvpnPagesNotHonouredOnA(String value) {
    return 'Not honoured on a phone: $value';
  }

  @override
  String get emberOpenvpnPagesOpenvpn => 'OpenVPN';

  @override
  String get emberOpenvpnPagesOpenvpnHereIsA =>
      'OpenVPN here is a plain client for your own .ovpn profiles — manage them and their saved credentials in the Servers tab.';

  @override
  String get emberOpenvpnPagesOpenvpnLogs => 'OpenVPN logs';

  @override
  String get emberOpenvpnPagesOpenvpnProfiles => 'OpenVPN profiles';

  @override
  String get emberOpenvpnPagesPasteAOvpnProfile => 'Paste a .ovpn profile';

  @override
  String emberOpenvpnPagesProfile(String name) {
    return 'Profile: $name';
  }

  @override
  String get emberOpenvpnPagesProfileName => 'Profile name';

  @override
  String get emberOpenvpnPagesProfiles => 'Profiles';

  @override
  String get emberOpenvpnPagesRemoveSaved => 'Remove saved';

  @override
  String get emberOpenvpnPagesRenameProfile => 'Rename profile';

  @override
  String get emberOpenvpnPagesSaveOnThisDevice =>
      'Save on this device (keystore)';

  @override
  String get emberOpenvpnPagesSavedCredentials => 'Saved credentials';

  @override
  String get emberOpenvpnPagesSavedCredentialsCouldNot =>
      'Saved credentials could not be read on this device. Set them again to replace the entry.';

  @override
  String emberOpenvpnPagesSavedCredentialsRemovedFor(String name) {
    return 'Saved credentials removed for $name';
  }

  @override
  String get emberOpenvpnPagesSearchProfiles => 'Search profiles';

  @override
  String get emberOpenvpnPagesSessionTrail => 'Session trail';

  @override
  String get emberOpenvpnPagesSetCredentials => 'Set credentials';

  @override
  String get emberOpenvpnPagesStatus => 'Status';

  @override
  String get emberOpenvpnPagesThatProfileCouldNot =>
      'that profile could not be imported';

  @override
  String get emberOpenvpnPagesThatTextIsNot =>
      'that text is not an OpenVPN client profile';

  @override
  String get emberOpenvpnPagesTheCoreRejectedIt => 'the core rejected it';

  @override
  String get emberOpenvpnPagesTheLogsCouldNot =>
      'The logs could not be loaded.';

  @override
  String get emberOpenvpnPagesTheOpenvpnCoreIs =>
      'The OpenVPN core is not included in this build (it ships for arm64 phones).';

  @override
  String get emberOpenvpnPagesTheOpenvpnEngineFailed =>
      'The OpenVPN engine failed';

  @override
  String get emberOpenvpnPagesTheSavedCredentialsCould =>
      'The saved credentials could not be read on this device — enter them again to replace them.';

  @override
  String emberOpenvpnPagesTheSavedCredentialsFor(String name) {
    return 'The saved credentials for $name did not work. Re-enter them? The saved pair is replaced.';
  }

  @override
  String get emberOpenvpnPagesTheServerRejectedThe =>
      'The server rejected the saved password';

  @override
  String get emberOpenvpnPagesUsernameEmail => 'Username / email';

  @override
  String get emberOpenvpnPagesYourOwnOvpnProfiles =>
      'Your own .ovpn profiles — import one, tap to select, connect from Home. Long-press a profile to manage its saved credentials.';

  @override
  String get emberOpenvpnPagesYourOwnProfiles => 'Your own profiles';

  @override
  String get emberPsiphonPagesAddCdnEdge => 'Add CDN edge';

  @override
  String get emberPsiphonPagesAddCustomEdge => 'Add custom edge';

  @override
  String get emberPsiphonPagesAggressiveTunnelEstablishmentAttempts =>
      'Aggressive tunnel establishment attempts';

  @override
  String get emberPsiphonPagesBridgeMode => 'Bridge mode';

  @override
  String get emberPsiphonPagesBridgesOnly => 'Bridges only';

  @override
  String get emberPsiphonPagesCdnEdges => 'CDN edges';

  @override
  String get emberPsiphonPagesCdnFronting => 'CDN fronting';

  @override
  String get emberPsiphonPagesChainThroughTheUpstream =>
      'Chain through the upstream proxy set below';

  @override
  String get emberPsiphonPagesConnectionMethod => 'Connection method';

  @override
  String get emberPsiphonPagesConnectionStrategy => 'Connection strategy';

  @override
  String get emberPsiphonPagesCustomEdgesAreTest =>
      'Custom edges are test-only';

  @override
  String emberPsiphonPagesCustomTestOnlySni(String value) {
    return 'custom · test only · SNI $value';
  }

  @override
  String get emberPsiphonPagesDeleteTheSavedPsiphon =>
      'Delete the saved Psiphon logs?';

  @override
  String get emberPsiphonPagesDisableTimeouts => 'Disable timeouts';

  @override
  String get emberPsiphonPagesEachEntryIsTested =>
      'Each entry is tested with a real TCP + TLS handshake; the number is that handshake\'s latency. Only built-in Akamai/Fastly edges feed the core — custom edges are a test-only watchlist.';

  @override
  String emberPsiphonPagesEdges(String latDigits) {
    return '$latDigits edges';
  }

  @override
  String get emberPsiphonPagesEnginePsiphon => 'ENGINE · PSIPHON';

  @override
  String get emberPsiphonPagesEveryProtocolDirectNo =>
      'Every protocol, direct — no fronting, no in-proxy';

  @override
  String get emberPsiphonPagesExitRegion => 'Exit Region';

  @override
  String get emberPsiphonPagesFeedTheFastestReachable =>
      'Feed the fastest reachable edges to the core';

  @override
  String get emberPsiphonPagesFrontedMeekAimedAt =>
      'Fronted meek aimed at the tested clean edge IPs';

  @override
  String get emberPsiphonPagesIpOrHostname => 'IP or hostname';

  @override
  String emberPsiphonPagesLastWinnerOnThis(String psiphonMethodName) {
    return 'Last winner on this network: $psiphonMethodName';
  }

  @override
  String get emberPsiphonPagesMeekThroughCdnFront =>
      'Meek through CDN front domains, with scanned + tested edges';

  @override
  String get emberPsiphonPagesNoBridges => 'No bridges';

  @override
  String get emberPsiphonPagesNoEdgesYetThe =>
      'No edges yet — the built-in list loads with the engine, or add a custom edge below.';

  @override
  String get emberPsiphonPagesOnlyThroughYourPaired =>
      'Only through your paired personal Conduit station';

  @override
  String emberPsiphonPagesPaired(String value) {
    return 'Paired: $value';
  }

  @override
  String get emberPsiphonPagesPasteAFriendS =>
      'Paste a friend\'s psiphon://pair/ link to use their private Conduit station.';

  @override
  String get emberPsiphonPagesPersonalConduitPairing =>
      'Personal Conduit pairing';

  @override
  String get emberPsiphonPagesPinThisEdge => 'Pin this edge';

  @override
  String get emberPsiphonPagesProbeTheEdgeList =>
      'Probe the edge list with a TLS handshake at connect, so fresh results feed the core';

  @override
  String get emberPsiphonPagesPsiphon => 'Psiphon';

  @override
  String get emberPsiphonPagesPublicShirokhorshidServerSet =>
      'Public Shirokhorshid server set instead of the built-in one';

  @override
  String get emberPsiphonPagesRemoveEdge => 'Remove edge?';

  @override
  String get emberPsiphonPagesRemovePairing => 'Remove pairing';

  @override
  String emberPsiphonPagesRemoveTheCustomEdge(String value) {
    return 'Remove the custom edge $value?';
  }

  @override
  String get emberPsiphonPagesSavePairing => 'Save pairing';

  @override
  String get emberPsiphonPagesScanCdnEdgesBefore =>
      'Scan CDN edges before connecting';

  @override
  String get emberPsiphonPagesScannedTestedEdgesCarry =>
      'Scanned + tested edges carry the fronted rung';

  @override
  String get emberPsiphonPagesShiroBootstrap => 'Shiro bootstrap';

  @override
  String get emberPsiphonPagesSlowerAttemptsFewerEarly =>
      'Slower attempts, fewer early give-ups';

  @override
  String emberPsiphonPagesSni(String value, String value2) {
    return '$value · SNI $value2';
  }

  @override
  String get emberPsiphonPagesSniHostname => 'SNI hostname';

  @override
  String emberPsiphonPagesSocks12700(String latDigits) {
    return 'SOCKS 127.0.0.1:$latDigits';
  }

  @override
  String get emberPsiphonPagesStrongMode => 'Strong mode';

  @override
  String get emberPsiphonPagesTestAll => 'Test all';

  @override
  String get emberPsiphonPagesThisIsNotA =>
      'This is not a Conduit pairing link — it starts with psiphon://pair/';

  @override
  String get emberPsiphonPagesTriesEachMethodIn =>
      'Tries each method in order; the winner on this network goes first next time';

  @override
  String get emberPsiphonPagesTunnelThroughOtherUsers =>
      'Tunnel through other users\' Conduit stations (WebRTC)';

  @override
  String get emberPsiphonPagesUseFastestAutomatically =>
      'Use fastest automatically';

  @override
  String get emberRegionhopPageBridgeCredentials => 'Bridge credentials';

  @override
  String get emberRegionhopPageConnectToPanel => 'Connect to panel';

  @override
  String emberRegionhopPageConnected(String value) {
    return 'CONNECTED · $value';
  }

  @override
  String emberRegionhopPageCouldNotLoadThe(String value) {
    return 'Could not load the locations — $value';
  }

  @override
  String get emberRegionhopPageEditPanelDetails => 'Edit panel details';

  @override
  String emberRegionhopPageExit(String ip) {
    return 'Exit $ip';
  }

  @override
  String emberRegionhopPageExit2(String exitRegion) {
    return 'Exit $exitRegion';
  }

  @override
  String get emberRegionhopPageLoadingLocations => 'LOADING LOCATIONS';

  @override
  String get emberRegionhopPageNoExitMeasuredYet => 'No exit measured yet';

  @override
  String get emberRegionhopPageNoLocationsOnThis =>
      'No locations on this panel yet — add them in the web panel.';

  @override
  String get emberRegionhopPageOneLinePerLocation =>
      'One line per location: name port user password';

  @override
  String emberRegionhopPagePanel(String latDigits, String value) {
    return 'PANEL · $latDigits $value';
  }

  @override
  String get emberRegionhopPagePanelNotConnected => 'PANEL · NOT CONNECTED';

  @override
  String get emberRegionhopPagePanelPassword => 'Panel password';

  @override
  String get emberRegionhopPagePanelUnreachable => 'PANEL UNREACHABLE';

  @override
  String get emberRegionhopPagePanelUrl => 'Panel URL';

  @override
  String get emberRegionhopPageRegionhop => 'RegionHop';

  @override
  String get emberRegionhopPageRegionhopIsYourOwn =>
      'RegionHop is your own server’s Psiphon exits: each location is a tunnel on the server, reached through an authenticated relay on the same box. Nothing here contacts the panel until you tap Connect.';

  @override
  String get emberRegionhopPageSelfHostedPsiphonPanel =>
      'Self-hosted Psiphon panel';

  @override
  String get emberRegionhopPageTheFullPanelAddress =>
      'The full panel address, including its path';

  @override
  String get emberRegionhopPageThePanelReportedToo =>
      'the panel reported too many login attempts';

  @override
  String emberRegionhopPageTheTunnelIsUp(String name) {
    return 'The tunnel is up but the relay did not answer — check regionhop-relay@$name on the server.';
  }

  @override
  String emberUrnetworkEnginePagesAccount(String label, String value) {
    return 'Account: $label$value';
  }

  @override
  String get emberUrnetworkEnginePagesAppliesToTheNext =>
      'Applies to the next connect';

  @override
  String get emberUrnetworkEnginePagesBestAvailableIsThe =>
      'Best Available is the default';

  @override
  String get emberUrnetworkEnginePagesBestAvailableUrnetworkPicks =>
      'Best Available — URnetwork picks the strongest exit itself.';

  @override
  String emberUrnetworkEnginePagesConnected(String value) {
    return 'Connected$value';
  }

  @override
  String emberUrnetworkEnginePagesConnectsWith(String label) {
    return 'Connects with: $label';
  }

  @override
  String get emberUrnetworkEnginePagesDeleteTheSavedUrnetwork =>
      'Delete the saved URnetwork logs?';

  @override
  String get emberUrnetworkEnginePagesEngine => 'Engine';

  @override
  String get emberUrnetworkEnginePagesLoadingLocations => 'Loading locations…';

  @override
  String emberUrnetworkEnginePagesLocation(String reqName) {
    return 'Location: $reqName';
  }

  @override
  String get emberUrnetworkEnginePagesLocation2 => 'Location';

  @override
  String emberUrnetworkEnginePagesLocation3(String locationName) {
    return 'Location: $locationName';
  }

  @override
  String get emberUrnetworkEnginePagesLocationBestAvailable =>
      'Location: Best Available';

  @override
  String get emberUrnetworkEnginePagesNoAccountYetAccounts =>
      'No account yet. Accounts and hosted proxies live on the URnetwork page in Settings.';

  @override
  String get emberUrnetworkEnginePagesNoLogsYet => 'No logs yet.';

  @override
  String get emberUrnetworkEnginePagesNoUrnetworkAccountAdd =>
      'No URnetwork account — add one under Settings → URnetwork.';

  @override
  String get emberUrnetworkEnginePagesNoUrnetworkAccountYet =>
      'No URnetwork account yet — add one under Settings → URnetwork.';

  @override
  String emberUrnetworkEnginePagesProviders(String latDigits) {
    return 'Providers: $latDigits';
  }

  @override
  String get emberUrnetworkEnginePagesTheStrongestExitChosen =>
      'The strongest exit, chosen by URnetwork';

  @override
  String get emberUrnetworkEnginePagesTheUrnetworkCoreIs =>
      'The URnetwork core is not included in this build (it ships for arm64 phones).';

  @override
  String get emberUrnetworkEnginePagesTheUrnetworkEngineFailed =>
      'The URnetwork engine failed to start';

  @override
  String get emberUrnetworkEnginePagesUrnetworkLogs => 'URnetwork logs';

  @override
  String get emberUrnetworkPageAddAccount => 'Add account';

  @override
  String get emberUrnetworkPageAddProxy => 'Add proxy';

  @override
  String get emberUrnetworkPageAnyProviderOnThe =>
      'Any provider on the network';

  @override
  String get emberUrnetworkPageApiKey => 'API key';

  @override
  String get emberUrnetworkPageApiKeyUrn => 'API key (urn_…)';

  @override
  String emberUrnetworkPageBalanceLeft(String urFormatBytes) {
    return 'Balance · $urFormatBytes left';
  }

  @override
  String get emberUrnetworkPageBestAvailable => 'Best available';

  @override
  String emberUrnetworkPageConfigs(String profileCount) {
    return '$profileCount configs';
  }

  @override
  String get emberUrnetworkPageDeleteProxy => 'Delete proxy';

  @override
  String get emberUrnetworkPageDeleteThisHostedProxy =>
      'Delete this hosted proxy from the account? Its profiles are removed and the proxy stops working everywhere it was used.';

  @override
  String get emberUrnetworkPageExitReplacing => 'exit replacing';

  @override
  String get emberUrnetworkPageLabelOptional => 'Label (optional)';

  @override
  String emberUrnetworkPageLeft(
    String label,
    String urFormatBytes,
    String value,
  ) {
    return '$label · $urFormatBytes left$value';
  }

  @override
  String get emberUrnetworkPageNewHostedProxy => 'New hosted proxy';

  @override
  String get emberUrnetworkPageNoConfigsYet => 'No configs yet';

  @override
  String get emberUrnetworkPageNoHostedProxiesOn =>
      'No hosted proxies on this account yet — add one to get its configs.';

  @override
  String get emberUrnetworkPageNoUrnetworkAccountsYet =>
      'No URnetwork accounts yet. Add an account with its API key and its hosted proxies appear as configs, named by their exit country.';

  @override
  String get emberUrnetworkPageNotRefreshedYet => 'Not refreshed yet';

  @override
  String get emberUrnetworkPageOneProvideru2019sExitYours =>
      'One provider’s exit, yours alone, reporting its country. Off: a shared exit in the country.';

  @override
  String emberUrnetworkPageProviders(String providerCount) {
    return '$providerCount providers';
  }

  @override
  String emberUrnetworkPageRefreshed(String _timeOf) {
    return 'Refreshed $_timeOf';
  }

  @override
  String get emberUrnetworkPageRemoveAccount => 'Remove account';

  @override
  String emberUrnetworkPageRemoveItsApiKey(String displayName) {
    return 'Remove $displayName? Its API key is deleted from the vault and its managed profiles are removed. The account itself at URnetwork is not touched.';
  }

  @override
  String get emberUrnetworkPageResidentialExitsFromYour =>
      'Residential exits from your URnetwork accounts';

  @override
  String get emberUrnetworkPageSharedExit => 'Shared exit';

  @override
  String get emberUrnetworkPageTheKeyIsStored =>
      'The key is stored in the device vault only — never in the app’s settings or backups.';

  @override
  String get emberUrnetworkPageUniqueExit => 'unique exit';

  @override
  String get emberUrnetworkPageUniqueExitUrPro => 'Unique exit (UR Pro)';

  @override
  String get emberUrnetworkPageUrPro => 'UR Pro';

  @override
  String get emberUrnetworkPageUrnetwork => 'URnetwork';

  @override
  String get emberUrnetworkPageUrnetworkAnsweredInAn =>
      'URnetwork answered in an unexpected way.';

  @override
  String get emberUrnetworkPageWaitingForAnExit => 'waiting for an exit';

  @override
  String get emberWarpSettingsPageAFreshWarpIdentity =>
      'A fresh WARP identity is saved.';

  @override
  String get emberWarpSettingsPageAWarpIdentityIs =>
      'A WARP identity is saved on this device. It is never re-registered silently — only the Renew button below replaces it.';

  @override
  String get emberWarpSettingsPageChainExitShaping => 'Chain exit shaping';

  @override
  String get emberWarpSettingsPageCoreLogTail => 'Core log (tail)';

  @override
  String get emberWarpSettingsPageEchLookupResolverDoh =>
      'ECH lookup resolver (DoH)';

  @override
  String get emberWarpSettingsPageEmberwarpSettings => 'EmberWarp settings';

  @override
  String get emberWarpSettingsPageExitDialModeExact =>
      'Exit dial mode (exact text)';

  @override
  String get emberWarpSettingsPageExitFinalmaskJson => 'Exit finalmask (JSON)';

  @override
  String get emberWarpSettingsPageExitLocationEmptyAny =>
      'Exit location (empty = any)';

  @override
  String get emberWarpSettingsPageFragmentTheFirstFlight =>
      'Fragment the first flight (H2)';

  @override
  String get emberWarpSettingsPageGatewayScan => 'Gateway scan';

  @override
  String get emberWarpSettingsPageGoolWgOverMasque => 'Gool (WG over MASQUE)';

  @override
  String get emberWarpSettingsPageHttp2Tcp => 'HTTP/2 (TCP)';

  @override
  String get emberWarpSettingsPageInTunnelDnsEmpty =>
      'In-tunnel DNS (empty = core default)';

  @override
  String get emberWarpSettingsPageIpVersion => 'IP version';

  @override
  String get emberWarpSettingsPageKnownEndpoints => 'Known endpoints';

  @override
  String get emberWarpSettingsPageMasqueSni => 'MASQUE SNI';

  @override
  String get emberWarpSettingsPageMimMasqueOverMasque =>
      'MiM (MASQUE over MASQUE)';

  @override
  String get emberWarpSettingsPageNoIdentityYetThe =>
      'No identity yet: the first connect registers one anonymously with Cloudflare.';

  @override
  String get emberWarpSettingsPagePinnedGatewayHostPort =>
      'Pinned gateway (host:port, empty = scan)';

  @override
  String get emberWarpSettingsPagePinningSetsTheGateway =>
      'Pinning sets the gateway above; clearing it hands the search back to the core scan.';

  @override
  String get emberWarpSettingsPageQuicH3 => 'QUIC (H3)';

  @override
  String get emberWarpSettingsPageResetIdentity => 'Reset identity';

  @override
  String get emberWarpSettingsPageResetIdentity2 => 'Reset identity?';

  @override
  String get emberWarpSettingsPageTheRenewalDidNot =>
      'The renewal did not complete — check the connection and try again.';

  @override
  String get emberWarpSettingsPageTheSavedWarpIdentity =>
      'The saved WARP identity is discarded. The next connect registers a fresh one.';

  @override
  String get emberWarpSettingsPageTheUnderlayEveryV2ray =>
      'The underlay every V2Ray session dials through. Applies to the next session.';

  @override
  String get emberWarpSettingsPageTheseTwoShapeThe =>
      'These two shape the exit hop when EmberWarp runs as the V2Ray underlay: the exit-node is the hop that really dials. In standalone EmberWarp mode there is no Xray in the path, so they rest.';

  @override
  String get emberWarpSettingsPageWithEchOnThe =>
      'With ECH on, the gateway lookup always uses an encrypted resolver — never plain DNS.';

  @override
  String get emberWgScanPageConnecting => 'Connecting…';

  @override
  String emberWgScanPageCurrentEndpoint(String address, String port) {
    return 'Current endpoint: $address:$port';
  }

  @override
  String get emberWgScanPageDisconnectBeforeScanningThe =>
      'Disconnect before scanning — the probes must travel directly, not through the running tunnel.';

  @override
  String get emberWgScanPageEndpointScanningProbesCloudflare =>
      'Endpoint scanning probes Cloudflare WARP endpoints — this config’s peer is not a WARP peer, so a scan could never find an answer for it.';

  @override
  String emberWgScanPageHandshakeMs(String latDigits) {
    return 'handshake $latDigits ms';
  }

  @override
  String get emberWgScanPageNoEndpointAnsweredThe =>
      'No endpoint answered the handshake. The network may be filtering WireGuard, or the sampled endpoints are down.';

  @override
  String emberWgScanPageProbedOfEndpoints(String latDigits, String latDigits2) {
    return 'Probed $latDigits of $latDigits2 endpoints…';
  }

  @override
  String get emberWgScanPageScanAgain => 'Scan again';

  @override
  String get emberWgScanPageScanEndpoints => 'Scan endpoints';

  @override
  String get emberWgScanPageStartScan => 'Start scan';

  @override
  String get emberWgScanPageThatEndpointAnsweredThe =>
      'That endpoint answered the scan but the tunnel did not start — check the core logs.';

  @override
  String get emberWgScanPageTheScanCouldNot =>
      'The scan could not run. Try again.';

  @override
  String get emberWgScanPageTheScanSamplesEndpoints =>
      'The scan samples endpoints from Cloudflare’s WARP ranges and probes each with a real WireGuard handshake using this config’s own keys and AmneziaWG parameters. Only endpoints that answer the handshake are listed, with the handshake time.';

  @override
  String get emberWgScanPageThisConfigu2019sKeysOr =>
      'This config’s keys or AmneziaWG values could not be used for a handshake probe. Check the config in the editor first.';

  @override
  String emberWgScanPageWorkingEndpointTapOne(String latDigits, String value) {
    return '$latDigits working endpoint$value — tap one to use it and connect.';
  }

  @override
  String get emberWireguardPagesAddManually => 'Add manually';

  @override
  String get emberWireguardPagesAllowedIps => 'ALLOWED IPS';

  @override
  String get emberWireguardPagesAmneziawg20 => 'AmneziaWG 2.0';

  @override
  String get emberWireguardPagesAmneziawgFailedRunningPlain =>
      'AmneziaWG failed — running plain WireGuard';

  @override
  String get emberWireguardPagesAmneziawgRunsObfuscated =>
      'AmneziaWG — runs obfuscated';

  @override
  String get emberWireguardPagesAppsAllAppsUse =>
      'Apps: all apps use this tunnel';

  @override
  String emberWireguardPagesAppsAppsBypassThis(String latDigits) {
    return 'Apps: $latDigits apps bypass this tunnel';
  }

  @override
  String emberWireguardPagesAppsOnlySelectedApps(String latDigits) {
    return 'Apps: only $latDigits selected apps use this tunnel';
  }

  @override
  String get emberWireguardPagesBringYourOwnConfig => 'Bring your own config';

  @override
  String get emberWireguardPagesCarriesThePeeru2019sUdp =>
      'Carries the peer’s UDP inside a WebSocket tunnel (wstunnel) — for networks where the WireGuard endpoint is blocked but a ws/wss endpoint passes. A wstunnel server must run at the other end; it dials the real peer. Applies to WireGuard configs on the V2Ray engine; AmneziaWG-engine sessions are not wrapped.';

  @override
  String get emberWireguardPagesConfigFileSaved => 'Config file saved';

  @override
  String emberWireguardPagesConnected(String displayName) {
    return 'Connected: $displayName';
  }

  @override
  String get emberWireguardPagesCopyAConfFileu2019s =>
      'Copy a .conf file’s text first, then tap import';

  @override
  String get emberWireguardPagesCopyAWireguardLink =>
      'Copy a wireguard:// link first, then tap import';

  @override
  String get emberWireguardPagesCouldNotReadThat => 'Could not read that file';

  @override
  String get emberWireguardPagesCouldNotReadThe =>
      'Could not read the clipboard';

  @override
  String emberWireguardPagesDelete(String displayName) {
    return 'Delete $displayName?';
  }

  @override
  String emberWireguardPagesEndpoint(String address, String port) {
    return 'ENDPOINT $address:$port';
  }

  @override
  String get emberWireguardPagesEngineWireguard => 'ENGINE · WIREGUARD';

  @override
  String get emberWireguardPagesEnterTheWstunnelServer =>
      'Enter the wstunnel server URL.';

  @override
  String emberWireguardPagesExit(String value) {
    return 'Exit: $value';
  }

  @override
  String emberWireguardPagesExit2(String exitIp, String value) {
    return 'Exit $exitIp$value';
  }

  @override
  String get emberWireguardPagesExitUnverified => 'Exit: unverified';

  @override
  String get emberWireguardPagesExitVerifiedThroughThe =>
      'Exit verified through the tunnel';

  @override
  String get emberWireguardPagesExportConf => 'Export .conf';

  @override
  String get emberWireguardPagesFindAFasterEndpoint => 'Find a faster endpoint';

  @override
  String emberWireguardPagesHandshakeSAgo(String latDigits) {
    return 'Handshake ${latDigits}s ago';
  }

  @override
  String get emberWireguardPagesHowItRuns => 'How it runs';

  @override
  String get emberWireguardPagesImportConfFile => 'Import .conf file';

  @override
  String get emberWireguardPagesImportFile => 'Import file';

  @override
  String emberWireguardPagesImportedConfig(
    String latDigits,
    String value,
    String value2,
    String value3,
    String value4,
  ) {
    return 'Imported $latDigits config$value$value2$value3$value4';
  }

  @override
  String emberWireguardPagesImportedConfig2(String latDigits, String value) {
    return 'Imported $latDigits config$value';
  }

  @override
  String get emberWireguardPagesJ1J3NotSupported =>
      'J1–J3 not supported by this engine — ignored';

  @override
  String get emberWireguardPagesLastHandshake => 'LAST HANDSHAKE';

  @override
  String get emberWireguardPagesLinkCopied => 'Link copied';

  @override
  String get emberWireguardPagesNameForTheImported =>
      'Name for the imported config';

  @override
  String get emberWireguardPagesNoHandshakeYetThe =>
      'No handshake yet — the peer has not answered.';

  @override
  String get emberWireguardPagesNoPeerOfThis =>
      'No peer of this config carried traffic — the endpoints may be filtered or down';

  @override
  String get emberWireguardPagesNoResponseYet => 'No response yet';

  @override
  String get emberWireguardPagesNoWireguardConfigsYet =>
      'No WireGuard configs yet — import a .conf file or a wireguard:// link in the configurations panel.';

  @override
  String get emberWireguardPagesNothingHereYetImport =>
      'Nothing here yet. Import a .conf file from storage, or paste its text; several peers in one file become a fallback group.';

  @override
  String get emberWireguardPagesNothingImportableInThe =>
      'Nothing importable in the clipboard';

  @override
  String get emberWireguardPagesPasteConf => 'Paste .conf';

  @override
  String get emberWireguardPagesPasteLink => 'Paste link';

  @override
  String emberWireguardPagesPeersFallbackOn(String latDigits) {
    return '$latDigits peers · fallback on';
  }

  @override
  String get emberWireguardPagesPing => 'Ping —';

  @override
  String get emberWireguardPagesPingFailed => 'Ping failed';

  @override
  String emberWireguardPagesPingMs(String latDigits) {
    return 'Ping ${latDigits}ms';
  }

  @override
  String get emberWireguardPagesSAgo => 's ago';

  @override
  String get emberWireguardPagesSaveUrl => 'Save URL';

  @override
  String get emberWireguardPagesScanCloudflareWarpEndpoints =>
      'Scan Cloudflare WARP endpoints with this config’s own handshake.';

  @override
  String get emberWireguardPagesScanQr => 'Scan QR';

  @override
  String get emberWireguardPagesSelectAWireguardConfig =>
      'Select a WireGuard config first, then scan for its fastest endpoint.';

  @override
  String get emberWireguardPagesSessionsForwardThroughThis =>
      'Sessions forward through this server.';

  @override
  String get emberWireguardPagesThatFileIsNot =>
      'That file is not a valid WireGuard config';

  @override
  String get emberWireguardPagesThatFileIsToo =>
      'That file is too large to import (256 KB max)';

  @override
  String get emberWireguardPagesThatTextIsNot =>
      'That text is not a WireGuard config — no [Interface] section';

  @override
  String get emberWireguardPagesTheUrlMustStart =>
      'The URL must start with ws:// or wss:// — nothing was saved.';

  @override
  String get emberWireguardPagesTheUrlMustStart2 =>
      'The URL must start with ws:// or wss://.';

  @override
  String get emberWireguardPagesThisRemovesTheConfig =>
      'This removes the config and its stored traffic totals. If it is connected, it is disconnected first.';

  @override
  String get emberWireguardPagesTrafficIsFlowing => 'Traffic is flowing';

  @override
  String get emberWireguardPagesTunnelIsUpBut =>
      'Tunnel is up, but the peer has not answered yet — no traffic has flowed and the exit is unverified.';

  @override
  String emberWireguardPagesTunnelUp(String displayName) {
    return 'Tunnel up: $displayName';
  }

  @override
  String get emberWireguardPagesWireguard => 'WireGuard';

  @override
  String emberWireguardPagesWireguardConfigInThe(
    String latDigits,
    String value,
  ) {
    return '$latDigits WireGuard config$value in the store';
  }

  @override
  String emberWireguardPagesWireguardConfigPickOne(
    String latDigits,
    String value,
  ) {
    return '$latDigits WireGuard config$value — pick one in the configurations panel.';
  }

  @override
  String get emberWireguardPagesWireguardConfigurations =>
      'WireGuard configurations';

  @override
  String get emberWireguardPagesWireguardOverWebsocket =>
      'WireGuard over WebSocket';

  @override
  String get emberWireguardPagesWireguardRidesTheV2ray =>
      'WireGuard rides the V2Ray engine’s core as an outbound — the same tunnel, stats and routing as every other config. A config with several peers tries them in order until one carries traffic (peer fallback). A config with AmneziaWG parameters runs on Ember’s AmneziaWG engine instead, with the obfuscation applied for real; a peer the obfuscated tunnel cannot reach falls back to plain WireGuard.';

  @override
  String get emberWireguardPagesWstunnelServerUrl => 'wstunnel server URL';

  @override
  String get emberWireguardPagesYourOwnConfigsNo =>
      'Your own configs, no account';

  @override
  String get emberMozillaBootstrapOff => 'Off';

  @override
  String get emberMozillaBootstrapDirect => 'Direct';

  @override
  String get emberPsiphonPagesAutoFrontedAndPlain =>
      'Auto — fronted and plain rungs alternate';

  @override
  String get emberPsiphonPagesBridgesOnlyNoPlain =>
      'Bridges only — no plain direct rung';

  @override
  String get emberPsiphonPagesNoBridgesDirectAnd =>
      'No bridges — direct and relayed only';

  @override
  String get emberWireguardPagesImportNoteAwg =>
      ' — AmneziaWG parameters found: runs with AmneziaWG obfuscation (falls back to plain WireGuard if the obfuscated tunnel cannot reach the server)';

  @override
  String get emberWireguardPagesImportNoteJ =>
      ' — note: J1–J3 parameters are not supported by this engine and are ignored';

  @override
  String emberWireguardPagesImportNoteFamily(String familyNote) {
    return ' — note: $familyNote';
  }

  @override
  String emberLanternServersLine(String latDigits, String mode) {
    return '$latDigits SERVERS · $mode';
  }

  @override
  String get emberLanternModePrivate => 'PRIVATE';

  @override
  String get emberLanternModeAutomatic => 'AUTOMATIC';

  @override
  String get emberLanternModePinned => 'PINNED';

  @override
  String get emberOpenvpnPagesNoCleanStop => ' (no clean stop)';

  @override
  String get emberPsiphonPagesAStation => 'a station';

  @override
  String get emberAccountsAddAnyway => 'Add anyway';

  @override
  String get emberAccountsUnencryptedSubscription => 'Unencrypted subscription';

  @override
  String get emberBatteryReportLoading => 'Loading…';

  @override
  String get emberEmergencyConnectionReset => 'connection reset';

  @override
  String get emberEmergencyNoRoute => 'no route';

  @override
  String get emberEmergencyTimedOut => 'timed out';

  @override
  String get emberEmergencyTryWarp => 'Try WARP';

  @override
  String emberFastestPruneSheetAndMore(String keptNames, String latDigits) {
    return '$keptNames · and $latDigits more';
  }

  @override
  String emberFastestPruneSheetConfigs(String scopeName, String latDigits) {
    return '$scopeName · $latDigits configs';
  }

  @override
  String emberFastestPruneSheetConfigs2(String latDigits) {
    return '$latDigits configs';
  }

  @override
  String emberFastestPruneSheetIsTheActiveConfig(
    String value,
    String latDigits,
  ) {
    return '\"$value\" is the active config — it stays even though it is outside the fastest $latDigits.';
  }

  @override
  String get emberFastestPruneSheetKeepOnlyTheFastest =>
      'Keep only the fastest';

  @override
  String get emberFastestPruneSheetNoTestResultsYet =>
      'No test results yet in this scope — run Test All to measure every config first. Pruning without results would delete configs blind.';

  @override
  String emberFastestPruneSheetOfThemNeverTested(String latDigits) {
    return '$latDigits of them never tested';
  }

  @override
  String emberFastestPruneSheetOnlyConfigsInThis(
    String latDigits,
    String latDigits2,
  ) {
    return 'Only $latDigits configs in this scope — already within the fastest $latDigits2.';
  }

  @override
  String emberFastestPruneSheetOnlyOfConfigsHave(
    String latDigits,
    String latDigits2,
    String latDigits3,
  ) {
    return 'Only $latDigits of $latDigits2 configs have test results — the fastest $latDigits3 cannot be picked from that alone. Run Test All to measure the rest first.';
  }

  @override
  String emberFastestPruneSheetOnlyTestedConfigsCan(String latDigits) {
    return 'Only $latDigits tested configs can be kept — the rest exit in excluded countries, so there is nothing to prune.';
  }

  @override
  String emberFastestPruneSheetRemove(String latDigits) {
    return 'Remove $latDigits';
  }

  @override
  String get emberFastestPruneSheetRunTestAll => 'Run Test All';

  @override
  String emberFastestPruneSheetThisDeletesTheRemoved(String value) {
    return 'This deletes the removed profiles from this device and cannot be undone.$value';
  }

  @override
  String get emberLeakTestPageCannotBeMeasuredFrom =>
      'Cannot be measured from the app: only the resolver knows where it answers from. What the app controls is WHICH resolver is used (above).';

  @override
  String emberLeakTestPageCheckWhetherThisResolver(String dnsEndpoint) {
    return '$dnsEndpoint — check whether this resolver is reached through the tunnel.';
  }

  @override
  String get emberLeakTestPageCouldNotBeRead =>
      'Could not be read for this engine yet — give the session a few seconds.';

  @override
  String get emberLeakTestPageDnsCountryVsExit => 'DNS country vs exit country';

  @override
  String get emberLeakTestPageEncryptCopy => 'ENCRYPT & COPY';

  @override
  String get emberLeakTestPageEncryptDiagnostics => 'Encrypt diagnostics';

  @override
  String get emberLeakTestPageEncryptedDiagnosticsCopiedThe =>
      'Encrypted diagnostics copied — the password is the only way back in; Ember does not keep it.';

  @override
  String get emberLeakTestPageExitCountry => 'Exit country';

  @override
  String get emberLeakTestPageExitIp => 'Exit IP';

  @override
  String get emberLeakTestPageExportEncrypted => 'EXPORT ENCRYPTED';

  @override
  String get emberLeakTestPageExportLog => 'EXPORT LOG';

  @override
  String get emberLeakTestPageLiveJournal => 'LIVE JOURNAL';

  @override
  String get emberLeakTestPageNotReadYet => 'Not read yet.';

  @override
  String get emberLeakTestPageNothingIsConnectedConnect =>
      'Nothing is connected — connect first, then run the test.';

  @override
  String get emberLeakTestPageRepeatThePassword => 'Repeat the password';

  @override
  String get emberLeakTestPageRunAgain => 'Run again';

  @override
  String get emberLeakTestPageRunAllChecks => 'RUN ALL CHECKS';

  @override
  String emberLeakTestPageTheAddressTheInternet(String exitIp) {
    return '$exitIp — the address the internet sees. Ember has no pre-VPN reading of your real address to compare it with, so this row cannot prove the tunnel is carrying you.';
  }

  @override
  String get emberLeakTestPageTheInAppWebrtc =>
      'The in-app WebRTC probe gathered no ICE host candidates — WebRTC exposes no local address from inside the app right now.';

  @override
  String emberLeakTestPageTheInAppWebrtc2(String length, String value) {
    return 'The in-app WebRTC probe saw $length ICE host candidate(s): $value. The tunnel interface\'s own address is expected here; an address from your home or office LAN in this list is what a WebRTC leak looks like to a page that asks.';
  }

  @override
  String get emberLeakTestPageThePasswordsDoNot =>
      'The passwords do not match.';

  @override
  String get emberLeakTestPageThisEngineManagesIts =>
      'This engine manages its own DNS; the app cannot see which resolver answers.';

  @override
  String emberLeakTestPageThisSessionIsConfigured(String dnsEndpoint) {
    return '$dnsEndpoint — this session is configured to reach its resolver through the tunnel, encrypted. That is the configuration; the app cannot watch the queries themselves.';
  }

  @override
  String get emberLeakTestPageUseAtLeast8 => 'Use at least 8 characters.';

  @override
  String get emberLeakTestPageWebrtcInAppProbe => 'WebRTC (in-app probe)';

  @override
  String get emberLeakTestPageWebrtcLivesInBrowsers =>
      'WebRTC lives in browsers and calling apps, not in the tunnel — the app cannot measure it. While connected, a browser leak-test page shows what WebRTC reveals; with the VPN up it should show the exit IP, not your real one.';

  @override
  String get emberLeakTestPageWhatTheOutsideWorld =>
      'What the outside world sees while you are connected — and what no app can measure from the phone itself.';

  @override
  String get emberLicensesPageCcBySa4 => 'CC BY-SA 4.0';

  @override
  String get emberLicensesPageDnsttClient => 'dnstt client';

  @override
  String get emberLicensesPageEmberwarpCore => 'EmberWarp core';

  @override
  String get emberLicensesPageGeoipDataNotice => 'GeoIP data notice';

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
  String get emberLicensesPageMitLicense => 'MIT License';

  @override
  String get emberLicensesPageMozillaPublicLicense2 =>
      'Mozilla Public License 2.0';

  @override
  String get emberLicensesPageOfflineCountryDataV2fly =>
      'Offline country data (v2fly/geoip)';

  @override
  String get emberLicensesPageOpenvpn3Core => 'OpenVPN3 core';

  @override
  String get emberLicensesPagePsiphonCore => 'Psiphon core';

  @override
  String get emberLicensesPagePublicDomainCc0 => 'Public domain (CC0)';

  @override
  String get emberLicensesPageReadTheAgpl3 => 'Read the AGPL-3.0 text';

  @override
  String get emberLicensesPageReadTheCcBy => 'Read the CC BY-SA 4.0 text';

  @override
  String get emberLicensesPageReadTheDataNotice => 'Read the data notice';

  @override
  String get emberLicensesPageReadTheGpl3 => 'Read the GPL-3.0 text';

  @override
  String get emberLicensesPageReadTheMitText => 'Read the MIT text';

  @override
  String get emberLicensesPageShirokhorshidBootstrap =>
      'Shirokhorshid bootstrap';

  @override
  String get emberLicensesPageSourceErebeWstunnel => 'Source: erebe/wstunnel';

  @override
  String get emberLicensesPageSourceMatinsenpaiSenpaiscanner =>
      'Source: matinsenpai/senpaiscanner';

  @override
  String get emberLicensesPageSourceMygodDnstt => 'Source: Mygod/dnstt';

  @override
  String get emberLicensesPageSourceOpenvpnOpenvpn3 =>
      'Source: OpenVPN/openvpn3';

  @override
  String get emberLicensesPageSourcePatternihaAether =>
      'Source: patterniha/Aether';

  @override
  String get emberLicensesPageSourcePsiphonLabsPsiphon =>
      'Source: Psiphon-Labs/psiphon-tunnel-core';

  @override
  String get emberLicensesPageSourceShirokhorshidShirokhorshidAndroid =>
      'Source: shirokhorshid/shirokhorshid-android';

  @override
  String get emberLicensesPageSourceV2flyGeoip => 'Source: v2fly/geoip';

  @override
  String get emberLicensesPageSourceWgtunnelAndroid =>
      'Source: wgtunnel/android';

  @override
  String get emberLicensesPageSourceWgtunnelCore => 'Source: wgtunnel/core';

  @override
  String get emberLicensesPageSourceXtlsXrayCore => 'Source: XTLS/Xray-core';

  @override
  String get emberLicensesPageTheAmneziawgEngineThe =>
      'The AmneziaWG engine: the tunnel backend, its Android JNI bridge and its config parser, from the WG Tunnel project by Zane Schepke and contributors. Its tunnel library is built on amneziawg-go by the Amnezia VPN team (MIT License), its config parser embeds a Curve25519 implementation (Apache License 2.0), and the backend links hev-socks5-tunnel, Copyright (c) hev and contributors (MIT License), per the core’s NOTICE file.';

  @override
  String get emberLicensesPageTheDnsttUnderlayu2019sTunnel =>
      'The DNSTT underlay’s tunnel client, by David Fifield and contributors — DNS tunnel transport for the V2Ray chain.';

  @override
  String get emberLicensesPageTheLicenseTextCould =>
      'The license text could not be loaded.';

  @override
  String get emberLicensesPageTheNoticeTextCould =>
      'The notice text could not be loaded.';

  @override
  String get emberLicensesPageTheOfflineCountryTables =>
      'The offline country tables the app consults when an exit lookup cannot name a country: adapted from the v2fly/geoip release 202610050438 — country ranges converted to sorted, merged IP ranges, with private, test and unspecified groups omitted. The v2fly project also credits free IP geolocation data by DB-IP (CC BY 4.0).';

  @override
  String get emberLicensesPageTheOpenvpnEngineS =>
      'The OpenVPN engine’s protocol core.';

  @override
  String get emberLicensesPageTheOptionalShiroBootstrap =>
      'The optional Shiro bootstrap in Psiphon settings: the public partner bootstrap from the Shirokhorshid project (Shirokhorshid/MehrON) — identity set, embedded server list and fronting overrides, used only when the toggle is on.';

  @override
  String get emberLicensesPageThePsiphonEngineu2019sTunnel =>
      'The Psiphon engine’s tunnel core (psiphon-tunnel-core, by Psiphon Inc. and contributors), run through its Android host library.';

  @override
  String get emberLicensesPageTheSenpaiEndpointScanner =>
      'The Senpai endpoint scanner in the DPI Lab, by matinsenpai and contributors — the binary ships unmodified from the LML release, under the MIT License.';

  @override
  String get emberLicensesPageTheV2rayEngineWith =>
      'The V2Ray engine, with the dialMode / Finalmask / +one patches from the patterniha fork of XTLS/Xray-core.';

  @override
  String get emberLicensesPageTheWarpEngineIs =>
      'The WARP engine is built from the Aether client by patterniha (source at commit d58f9d5), renamed as its trademark policy requires. Under the AGPL, the complete corresponding source is available at the link below, and the full license text ships with the app.';

  @override
  String get emberLicensesPageTheWireguardOverWebsocket =>
      'The WireGuard-over-WebSocket forwarder, by erebe and contributors.';

  @override
  String get emberLicensesPageWgTunnelBackend => 'WG Tunnel backend';

  @override
  String get emberLicensesPageWstunnelClient => 'wstunnel client';

  @override
  String get emberLicensesPageXrayCorePatched => 'Xray core (patched)';

  @override
  String get emberPairingAllCodesReceivedEnter =>
      'All codes received — enter the password.';

  @override
  String get emberPairingClearedPointTheCamera =>
      'Cleared — point the camera at the transfer codes.';

  @override
  String emberPairingCodeOfScanThem(String value, String length) {
    return 'Code $value of $length — scan them in any order on the other device.';
  }

  @override
  String get emberPairingCreateTransferCodes => 'Create transfer codes';

  @override
  String get emberPairingFromGallery => 'From gallery';

  @override
  String emberPairingGotOfCodes(String received, String total) {
    return 'Got $received of $total codes…';
  }

  @override
  String get emberPairingNoTransferCodeFound =>
      'No transfer code found in that image.';

  @override
  String get emberPairingPointTheCameraAt =>
      'Point the camera at the transfer codes.';

  @override
  String get emberPairingSendToAnotherDevice => 'Send to another device';

  @override
  String get emberPairingStartOver => 'Start over';

  @override
  String emberPairingThatCodeBelongsTo(String received, String total) {
    return 'That code belongs to a different transfer ($received of $total collected here). Start over to receive that one instead.';
  }

  @override
  String get emberPairingThatPayloadIsNot =>
      'That payload is not an Ember backup.';

  @override
  String get emberPairingTheSavedDataCould =>
      'The saved data could not be read, so there is nothing to send.';

  @override
  String get emberPairingTransferPassword => 'Transfer password';

  @override
  String emberPairingTransferredConfigsSubscriptions(
    String profiles,
    String subscriptions,
    String value,
    String value2,
    String value3,
  ) {
    return 'Transferred: $profiles configs, $subscriptions subscriptions$value$value2$value3';
  }

  @override
  String get emberPairingUseAPasswordOf =>
      'Use a password of at least 4 characters.';

  @override
  String get emberPairingWrongPasswordOrThe =>
      'Wrong password, or the codes are damaged.';

  @override
  String get emberPairingYourConfigsAndSubscriptions =>
      'Your configs and subscriptions are sealed with a password only you know — the QR codes alone reveal nothing. On the other device: Settings → Restore → Receive from another device.';

  @override
  String get emberQrPagesCouldNotImportThat => 'Could not import that text.';

  @override
  String get emberQrPagesCouldNotReadThat => 'Could not read that file.';

  @override
  String emberQrPagesEmberImportFailed(String first) {
    return 'Ember import failed: $first';
  }

  @override
  String get emberQrPagesImportFromAFile => 'Import from a file';

  @override
  String get emberQrPagesNoQrCodeFound => 'No QR code found in that image';

  @override
  String get emberQrPagesNoteThisLinkWas =>
      'Note: this link was past its expiry — imported anyway (expiry is advisory).';

  @override
  String get emberQrPagesPointTheCameraAt =>
      'Point the camera at a QR code — a config link or a subscription URL.';

  @override
  String get emberQrPagesScanWithEmberOn =>
      'Scan with Ember on another device to add this subscription there.';

  @override
  String emberQrPagesSubscriptionAddedConfig(
    String name,
    String configs,
    String value,
  ) {
    return 'Subscription \"$name\" added ($configs config$value)';
  }

  @override
  String get emberQrPagesThatPasswordDidNot =>
      'That password did not open the protected link.';

  @override
  String get emberQrPagesThisShareLinkIs =>
      'This share link is protected with a password.';

  @override
  String get emberQrPagesThisSubscriptionAddressUses =>
      'This subscription address uses plain http, not https. The address itself is a private key, and anyone on the network path could read it and the configs it returns, or replace them. Add it only if you trust this network.';

  @override
  String get emberQrPagesTorchOff => 'Torch off';

  @override
  String get emberQrPagesTorchOn => 'Torch on';

  @override
  String get emberQrPagesUnlock => 'Unlock';

  @override
  String get emberRecycleBinPageDeletePermanently => 'Delete permanently?';

  @override
  String get emberRecycleBinPageDeletePermanently2 => 'Delete permanently';

  @override
  String emberRecycleBinPageDeletedConfig(String latDigits, String value) {
    return '$latDigits deleted config$value';
  }

  @override
  String get emberRecycleBinPageNothingHereConfigsYou =>
      'Nothing here. Configs you delete from a subscription wait here until you restore or permanently delete them.';

  @override
  String get emberRecycleBinPageRecentlyDeleted => 'Recently deleted';

  @override
  String get emberRecycleBinPageRestore => 'Restore';

  @override
  String get emberRecycleBinPageRestoringAConfigBrings =>
      'Restoring a config brings it straight back. Entries deleted before this build return the next time their subscription refreshes.';

  @override
  String emberRecycleBinPageWillLeaveThisList(String label, String name) {
    return '$label will leave this list for good. It will still stay deleted — a refresh of $name will not bring it back — but it can never be restored from here.';
  }

  @override
  String get emberRuleBuilderPageSave => 'Save';

  @override
  String get emberSmartGroupsPageASmartGroupGathers =>
      'A smart group gathers the configs a rule matches into one section of the config list. A config keeps its subscription too — the group is a second home, not a move.';

  @override
  String emberSmartGroupsPageConfig(String _memberCount, String _memberCount2) {
    return '$_memberCount config$_memberCount2';
  }

  @override
  String get emberSmartGroupsPageGroupNameOptional => 'Group name (optional)';

  @override
  String get emberSmartGroupsPageNoRulesYetAdd =>
      'No rules yet. Add one — for example, all VLESS configs, or every config under 150 ms.';

  @override
  String get emberSmartGroupsPageProtocolVlessVmessTrojan =>
      'Protocol (vless, vmess, trojan, …)';

  @override
  String get emberSmartGroupsPageTextToMatch => 'Text to match';

  @override
  String get emberSniSpoofPageAddARule => 'Add a rule';

  @override
  String get emberSniSpoofPageDeleteRule => 'Delete rule';

  @override
  String get emberSniSpoofPageEditRule => 'Edit rule';

  @override
  String get emberTrafficHistoryPage24Hours => '24 hours';

  @override
  String get emberTrafficHistoryPage7Days => '7 days';

  @override
  String get emberTrafficHistoryPageDeletedConfig => 'Deleted config';

  @override
  String emberTrafficHistoryPageInTheLast(String formatBytes, String label) {
    return '$formatBytes in the last $label';
  }

  @override
  String get emberTrafficHistoryPageNothingRecordedYetTraffic =>
      'Nothing recorded yet. Traffic is recorded while the Traffic history switch is on and a session moves data; older sessions were never recorded.';

  @override
  String emberTrafficHistoryPageUpDown(
    String formatBytes,
    String formatBytes2,
  ) {
    return 'Up $formatBytes · Down $formatBytes2';
  }

  @override
  String get emberXrayLogsPageAppliesOnTheNext =>
      'Applies on the next connect.';

  @override
  String get emberXrayLogsPageClearAllCoreLogs =>
      'Clear all core logs? This cannot be undone.';

  @override
  String get emberXrayLogsPageCoreLogLevel => 'Core log level';

  @override
  String get emberXrayLogsPageDraftRule => 'Draft rule';

  @override
  String get emberXrayLogsPageEmberDiagnosticsBundle =>
      'Ember diagnostics bundle';

  @override
  String get emberXrayLogsPageNoLogsYet => 'No logs yet';

  @override
  String get emberXrayLogsPageNoTargetFoundIn =>
      'No target found in that line.';

  @override
  String get emberXrayLogsPagePasteALogLine => 'Paste a log line';

  @override
  String get emberXrayLogsPageRuleFromLogLine => 'Rule from log line';

  @override
  String get emberXrayLogsPageRuleSavedVisualRules =>
      'Rule saved. Visual rules are off — enable them in Settings to apply it.';

  @override
  String get emberXrayLogsPageScrollLongLinesSideways =>
      'Scroll long lines sideways';

  @override
  String get emberXrayLogsPageTheLogsCouldNot =>
      'The logs could not be read. Try Refresh.';

  @override
  String get emberXrayLogsPageWrapLines => 'Wrap lines';

  @override
  String get emberDpiLabPageChooseAConfig => 'Choose a config';

  @override
  String get emberDpiLabPageTheRunWasStopped =>
      'The run was stopped before the first test.';

  @override
  String get emberDpiLabPageTheRunDidNot =>
      'The run did not start — the Lab may be off, or another Lab run may still be finishing.';

  @override
  String get emberDpiLabPageTheLabRunCould => 'The Lab run could not finish.';

  @override
  String get emberDpiLabPageTheWinnerCouldNot =>
      'The winner could not be saved.';

  @override
  String get emberDpiLabPageNothingWasRememberedThe =>
      'Nothing was remembered — the win could not be recorded for this network.';

  @override
  String get emberDpiLabPageThatPickCouldNot => 'That pick could not be saved.';

  @override
  String get emberDpiLabPageNothingWasFiledThe =>
      'Nothing was filed — the pick could not be recorded for this network.';

  @override
  String get emberDpiLabPageThatConfigIsNo =>
      'That config is no longer in your list — pick another config to connect.';

  @override
  String get emberDpiLabPageAConnectionIsAlready =>
      'A connection is already in progress.';

  @override
  String get emberDpiLabPageASessionIsPaused =>
      'A session is paused — resume or disconnect it first, then connect.';

  @override
  String get emberDpiLabPageAlreadyConnectedToThis =>
      'Already connected to this config — the remembered strategy applies from the next connect.';

  @override
  String get emberDpiLabPageAnotherEngineSessionIs =>
      'Another engine session is live — disconnect it first, then connect.';

  @override
  String emberDpiLabPageConnectFailed(String value) {
    return 'Connect failed: $value';
  }

  @override
  String get emberDpiLabPageTheConnectionWasCancelled =>
      'The connection was cancelled.';

  @override
  String get emberDpiLabPageJustNow => 'just now';

  @override
  String emberDpiLabPageMinAgo(String value) {
    return '$value min ago';
  }

  @override
  String emberDpiLabPageHAgo(String value) {
    return '$value h ago';
  }

  @override
  String emberDpiLabPageDAgo(String value) {
    return '$value d ago';
  }

  @override
  String get emberDpiLabPageStrategyLab => '‹ STRATEGY LAB';

  @override
  String get emberDpiLabPageTestResultsForThe =>
      'Test results for the selected config';

  @override
  String emberDpiLabPageTarget(String label, String address, String latDigits) {
    return 'TARGET · $label · $address:$latDigits';
  }

  @override
  String get emberDpiLabPageAboutTheLab => 'About the Lab';

  @override
  String get emberDpiLabPageClose => 'CLOSE';

  @override
  String emberDpiLabPageNetwork(String dpiLabNetworkLabel) {
    return 'Network: $dpiLabNetworkLabel';
  }

  @override
  String get emberDpiLabPageASessionIsLive =>
      'A session is live — discovery uses throwaway test cores and never touches it.';

  @override
  String get emberDpiLabPageABulkDelayTest =>
      'A bulk delay test is running — Lab tests queue behind it and may take longer.';

  @override
  String get emberDpiLabPageConfigToTest => 'Config to test';

  @override
  String get emberDpiLabPageNoConfigTheLab =>
      'No config the Lab can test. Its strategies shape the Xray core\'s TLS layer: WireGuard, Hysteria2 and QUIC configs build their own connection layer (QUIC is removed from the core), and sidecar-engine configs are dialed by their own engines — none of those can be shaped or graded honestly here.';

  @override
  String get emberDpiLabPageTestsRunOneAt =>
      'Tests run one at a time — Stop takes effect after the current test finishes (up to ~15 s).';

  @override
  String get emberDpiLabPageThePreviousConfigIs =>
      'The previous config is no longer available — pick another.';

  @override
  String emberDpiLabPageConfigNotListedWireguard(
    String excluded,
    String value,
  ) {
    return '$excluded config$value not listed: WireGuard, Hysteria2, QUIC and sidecar-engine configs, which the Lab cannot shape.';
  }

  @override
  String get emberDpiLabPageRunDiscovery => 'Run discovery';

  @override
  String get emberDpiLabPageSelectAll => 'Select all';

  @override
  String get emberDpiLabPageSelectNone => 'Select none';

  @override
  String get emberDpiLabPageTestOnlyThis => 'Test only this';

  @override
  String get emberDpiLabPageSoloNoTrafficHeading =>
      'This strategy carried no traffic';

  @override
  String emberDpiLabPageSoloNoTrafficBody(String label) {
    return 'Only $label was tested in this run — the other strategies were not probed, so this result says nothing about them.';
  }

  @override
  String get emberDpiLabPageTickAtLeastOne =>
      'Tick at least one strategy below to run.';

  @override
  String emberDpiLabPageTestsAllStrategiesBelow(String length) {
    return 'Tests all $length strategies below.';
  }

  @override
  String emberDpiLabPageTestsOfStrategiesUnticked(
    String labTicked,
    String length,
  ) {
    return 'Tests $labTicked of $length strategies — unticked ones keep their saved results.';
  }

  @override
  String get emberDpiLabPageStrategiesOnThisNetwork =>
      'Strategies on this network';

  @override
  String get emberDpiLabPageTickTheStrategiesA =>
      'Tick the strategies a run tests. A result stays saved for this config until its strategy is re-tested.';

  @override
  String get emberDpiLabPageTheZapretEngineRows =>
      'The “Zapret engine” rows run the real Zapret desync engine (ciadpi) as a local proxy. Its packet-forging techniques — bad-checksum fakes, sequence overlap, RST injection, IP fragmentation and QUIC splitting — need root on Android and are not included.';

  @override
  String get emberDpiLabPageNoEvasionNeededHere => 'No evasion needed here';

  @override
  String emberDpiLabPageWhatWorksHere(String label) {
    return 'What works here: $label';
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
    return '$detail Confirmed with a real check: YouTube loaded through the tunnel in $realMs ms$value. The quick test answered in $ms ms (probes $p0 / $p1 / $p2 ms) — the quick test alone never confirms a strategy.';
  }

  @override
  String emberDpiLabPageRememberedForConnectsOn(String filedLabel) {
    return 'Remembered for $filedLabel — connects on this network dial it first.';
  }

  @override
  String get emberDpiLabPageConnectNow => 'Connect now';

  @override
  String get emberDpiLabPageRunStopped => 'Run stopped';

  @override
  String get emberDpiLabPageNoStrategyCarriedTraffic =>
      'No strategy carried traffic';

  @override
  String get emberDpiLabPageTheRunWasStopped2 =>
      'The run was stopped before every strategy was tested, so this is not a verdict on the untested ones. Nothing tested before the stop passed the real check.';

  @override
  String get emberDpiLabPageNothingTestedHerePassed =>
      'Nothing tested here passed the real check on this network. A strategy that answers and then freezes is listed above as exactly that — it is not remembered as a winner. The server may be down, or this network may block the server\'s address itself, which no handshake shape can fix. A strategy above that answered can still be filed from its row as your own pick — recorded as a pick, not as a win.';

  @override
  String get emberDpiLabPageRememberedNetworks => 'Remembered networks';

  @override
  String get emberDpiLabPageForgetAll => 'Forget all';

  @override
  String get emberDpiLabPageStrategyUpdates => 'Strategy updates';

  @override
  String get emberDpiLabPageNoCommunityStrategiesInstalled =>
      'No community strategies installed yet. New strategies can arrive from the community feed — no app update needed — and join the list above.';

  @override
  String emberDpiLabPageCommunityStrategInstalledListed(
    String length,
    String value,
    String value2,
  ) {
    return '$length community strateg$value installed$value2. Listed above; used only while the Lab is on.';
  }

  @override
  String get emberDpiLabPageFindWorkingEndpointsOn =>
      'Find working endpoints on this network with the SenPaiScanner engine (its own Xray core, anti-DPI probes, neighbour scan). Top results import as ordinary profiles through a template you pick, and are re-checked with the real check — YouTube through the tunnel — before they are shown as working.';

  @override
  String emberDpiLabPageWorksMs(String realMs) {
    return 'Works · $realMs ms';
  }

  @override
  String get emberDpiLabPageFailedTheRealCheck =>
      'Failed the real check — YouTube did not load';

  @override
  String get emberDpiLabPageAnsweredTheRealCheck =>
      'Answered — the real check could not run';

  @override
  String get emberDpiLabPageAnswersThenTheSession =>
      'Answers, then the session freezes';

  @override
  String get emberDpiLabPageAnswersConfirmationCouldNot =>
      'Answers — confirmation could not run';

  @override
  String get emberDpiLabPageNotInThisRun => 'Not in this run';

  @override
  String emberDpiLabPageSaved(String ageLabel, String value) {
    return 'Saved $ageLabel$value';
  }

  @override
  String get emberDpiLabPageYourPick => 'Your pick';

  @override
  String get emberDpiLabPageUseThis => 'Use this';

  @override
  String get emberDpiLabPageSortedByPing =>
      'Sorted by ping — fastest confirmed first.';

  @override
  String get emberDpiLabPageDisabledWhileRunning =>
      'Not available while a Lab run is in progress — stop the run first.';

  @override
  String emberDpiLabPageRealFailedStage(String stage) {
    return 'Failed the real check at the $stage stage — YouTube did not load';
  }

  @override
  String emberDpiLabPageQuickMs(String ms) {
    return 'quick test $ms ms';
  }

  @override
  String get emberDpiLabPageBlockedUseThis =>
      'This strategy never answered, so there is nothing to use. Test it again or pick one that answered.';

  @override
  String get emberDpiLabPageRealChecking =>
      'Real check: loading YouTube through this strategy…';

  @override
  String get emberDpiLabPageHeldForRealCheck =>
      'Passed the quick test — waiting for the real check';

  @override
  String get emberDpiLabPageRealCheckPhase =>
      'Real check: each strategy that passed now loads YouTube through its own test core. The VPN stays exactly as it is — nothing connects by itself.';

  @override
  String get emberSenpaiPageTheScannerIsNot => 'The scanner is not available.';

  @override
  String get emberSenpaiPageScanFirstThereIs =>
      'Scan first — there is nothing to speed-test.';

  @override
  String get emberSenpaiPageTheScannerDidNot =>
      'The scanner did not start — see its state below.';

  @override
  String emberSenpaiPageSenpai(String endpoint) {
    return 'Senpai $endpoint';
  }

  @override
  String get emberSenpaiPageNothingWasImportedThe =>
      'Nothing was imported — the generated links did not parse.';

  @override
  String emberSenpaiPageImportedProfileNowRunning(String added, String value) {
    return 'Imported $added profile$value — now running the real check on them…';
  }

  @override
  String emberSenpaiPageImportedProfileEmberReal(
    String length,
    String value,
    String working,
    String value2,
    String value3,
  ) {
    return 'Imported $length profile$value: Ember real-checked: $working working$value2$value3. Checked with real test connections through the tunnel.';
  }

  @override
  String get emberSenpaiPageOffByDefaultWhen =>
      'Off by default. When on, the SenPaiScanner engine scans this network for answering endpoints (public IP sources, neighbour scan, anti-DPI probes with its own Xray core). A long scan lives with the app: if the app is killed mid-scan, the scan’s saved state makes it resumable here — it never dies silently.';

  @override
  String get emberSenpaiPageScan => 'Scan';

  @override
  String get emberSenpaiPageCandidatesToTry => 'Candidates to try';

  @override
  String get emberSenpaiPageTimeoutSeconds => 'Timeout (seconds)';

  @override
  String get emberSenpaiPagePortsCommaSeparated => 'Ports (comma separated)';

  @override
  String get emberSenpaiPageTargetsOptionalOnePer =>
      'Targets (optional, one per line)';

  @override
  String get emberSenpaiPageTopResultsToKeep => 'Top results to keep';

  @override
  String get emberSenpaiPageSpeedTestSizeKib => 'Speed-test size (KiB)';

  @override
  String get emberSenpaiPageMinimumSpeedMbitS => 'Minimum speed (Mbit/s)';

  @override
  String get emberSenpaiPageGentleMode => 'Gentle mode';

  @override
  String get emberSenpaiPageRequireWebsocket => 'Require WebSocket';

  @override
  String get emberSenpaiPageNeighbourScan => 'Neighbour scan';

  @override
  String get emberSenpaiPageDirectOnlyTargetsRequired =>
      'Direct only (targets required)';

  @override
  String get emberSenpaiPageAntiDpiProbesFinalmask =>
      'Anti-DPI probes (finalmask + uTLS shaping)';

  @override
  String get emberSenpaiPageSpeedTestResults => 'Speed-test results';

  @override
  String get emberSenpaiPageStopSavesState => 'Stop (saves state)';

  @override
  String get emberSenpaiPageMeasuringDirectSpeed => 'measuring direct speed';

  @override
  String get emberSenpaiPageCheckingAddresses => 'checking addresses';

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
    return 'Stage: $stage$value · tested $tested/$total · healthy $healthy · results $rowsTotal$value2$value3';
  }

  @override
  String get emberSenpaiPageTheScannerBinaryIs =>
      'The scanner binary is not available in this build.';

  @override
  String get emberSenpaiPageResults => 'Results';

  @override
  String get emberSenpaiPageMeasuredByTheScanneru2019s =>
      'Measured by the scanner’s own Xray — candidates, not verdicts. Import re-checks them with Ember’s real check.';

  @override
  String get emberSenpaiPageImportAsProfilesOf => 'Import as profiles of';

  @override
  String get emberSenpaiPageNoTlsVlessVmess =>
      'No TLS VLESS/VMess/Trojan profile to use as a template yet — import or create one first.';

  @override
  String get emberSenpaiPageImportTopResults => 'Import top results';

  @override
  String get emberSenpaiPageRealCheckPending => 'Real check: pending';

  @override
  String get emberSenpaiPageRealCheckCouldNot => 'Real check: could not run';

  @override
  String emberSenpaiPageRealCheckMs(String value) {
    return 'Real check: $value ms';
  }

  @override
  String get emberSenpaiPageRealCheckFailed => 'Real check: failed';

  @override
  String get emberCfScannerPageTheHostDidNot =>
      'The host did not resolve over DoH; probing the curated edges with its name as SNI.';

  @override
  String emberCfScannerPageProbingItsResolvedAddresses(String latDigits) {
    return 'Probing its $latDigits resolved addresses plus the curated edges.';
  }

  @override
  String get emberCfScannerPageTheScanFailedCheck =>
      'The scan failed — check the connection and try again.';

  @override
  String emberCfScannerPageNoEdgeAnsweredFor(String host) {
    return 'No edge answered for $host on this network.';
  }

  @override
  String emberCfScannerPageUse(String ip) {
    return 'Use $ip…';
  }

  @override
  String get emberCfScannerPageAsTheWarpEndpoint => 'As the WARP endpoint';

  @override
  String get emberCfScannerPageAsTheMasqueEndpoint => 'As the MASQUE endpoint';

  @override
  String emberCfScannerPagePinsThisEngineS(String ip) {
    return 'Pins this engine\'s endpoint to $ip:2408';
  }

  @override
  String get emberCfScannerPageAsTheEmberwarpGateway =>
      'As the EmberWarp gateway';

  @override
  String emberCfScannerPagePinsTheEmberwarpGateway(String ip) {
    return 'Pins the EmberWarp gateway to $ip:2408';
  }

  @override
  String get emberCfScannerPageAsAPsiphonCdn => 'As a Psiphon CDN edge';

  @override
  String emberCfScannerPageSniOnThePsiphon(String host) {
    return 'SNI $host, on the Psiphon edge list';
  }

  @override
  String get emberCfScannerPageCreateANewConfig =>
      'Create a new config with this address';

  @override
  String emberCfScannerPageOpensTheEditorWith(String ip) {
    return 'Opens the editor with $ip filled in';
  }

  @override
  String get emberCfScannerPageAsTheAddressOf =>
      'As the address of a config (SNI and Host stay as they are):';

  @override
  String emberCfScannerPageEndpointPinnedTo2408(String value, String ip) {
    return '$value endpoint pinned to $ip:2408. Clear it in the engine options to go back to the scan.';
  }

  @override
  String emberCfScannerPageCf(String ip) {
    return 'CF $ip';
  }

  @override
  String emberCfScannerPageEmberwarpGatewayPinnedTo(String ip) {
    return 'EmberWarp gateway pinned to $ip:2408. Clear it in EmberWarp settings to go back to the core scan.';
  }

  @override
  String emberCfScannerPageAddedToThePsiphon(String ip) {
    return '$ip added to the Psiphon CDN edges.';
  }

  @override
  String emberCfScannerPageNowUsesItsSni(String name, String ip) {
    return '$name now uses $ip — its SNI and Host are unchanged.';
  }

  @override
  String get emberCfScannerPageCloudflareCleanIp => 'Cloudflare clean IP';

  @override
  String get emberCfScannerPageFindsCloudflareEdgeIps =>
      'Finds Cloudflare edge IPs that answer from this network, for your own Cloudflare-fronted configs. An edge answers when it takes a TLS handshake for the host and replies to a HEAD request.';

  @override
  String get emberCfScannerPageSniHost => 'SNI / HOST';

  @override
  String get emberCfScannerPageHostSni => 'Host (SNI)';

  @override
  String get emberCfScannerPageResults => 'RESULTS';

  @override
  String get emberCfScannerPageNoAnsweringEdgesOn =>
      'No answering edges on this network.';

  @override
  String get emberCfScannerPageNoEdgeIpsTested => 'No edge IPs tested yet';

  @override
  String get emberCfScannerPageTapOneToUse =>
      'Tap one to use it as a profile\'s address. Only the address changes — the SNI and Host stay as they are.';

  @override
  String get emberChainBuilderPageEmberwarpWarp => 'EmberWarp (WARP)';

  @override
  String get emberChainBuilderPageDnsttDnsTunnel => 'DNSTT (DNS tunnel)';

  @override
  String get emberChainBuilderPageOlcrtcVideoCallTunnel =>
      'OLCRTC (video-call tunnel)';

  @override
  String get emberChainBuilderPageGiveTheChainA => 'Give the chain a name.';

  @override
  String get emberChainBuilderPageTheFirstHopMust =>
      'The first hop must be an engine (EmberWarp, Psiphon, DNSTT or OLCRTC) — a config cannot carry another config in this machinery.';

  @override
  String get emberChainBuilderPagePickTheExitConfig => 'Pick the exit config.';

  @override
  String get emberChainBuilderPageThatConfigIsServed =>
      'That config is served by the sidecar core — a chain underlay cannot carry it. Pick a config the Xray core serves directly.';

  @override
  String get emberChainBuilderPageThatConfigDependsOn =>
      'That config depends on UDP (WireGuard / QUIC / KCP) — the Psiphon hop cannot carry UDP, so the chain would connect and then silently drop its traffic.';

  @override
  String get emberChainBuilderPageThatWireguardConfigAlready =>
      'That WireGuard config already tunnels over a websocket (wstunnel) — stacking the underlay under it is not supported.';

  @override
  String get emberChainBuilderPageChainSaved => 'Chain saved';

  @override
  String get emberChainBuilderPageTheExitConfigNo =>
      'The exit config no longer exists — delete this chain.';

  @override
  String get emberChainBuilderPageChainAppliedForThe =>
      'Chain applied for the next session — the running session is not chained. Reconnect to use it.';

  @override
  String emberChainBuilderPageChainAppliedUnderConnect(
    String value,
    String name,
  ) {
    return 'Chain applied: $value under $name — connect from Home.';
  }

  @override
  String get emberChainBuilderPageAChainSendsYour =>
      'A chain sends your traffic through an underlay engine first, then out of the exit config. The first hop must be an engine — the cores cannot stack one config under another.';

  @override
  String get emberChainBuilderPageNewChain => 'New chain';

  @override
  String get emberChainBuilderPageChainName => 'Chain name';

  @override
  String get emberChainBuilderPageFirstHopUnderlayEngine =>
      'First hop (underlay engine)';

  @override
  String get emberChainBuilderPageExitConfig => 'Exit config';

  @override
  String get emberChainBuilderPagePickAConfig => 'Pick a config';

  @override
  String get emberChainBuilderPageSaveChain => 'Save chain';

  @override
  String get emberChainBuilderPageNoSavedChainsYet => 'No saved chains yet.';

  @override
  String get emberChainBuilderPageDeleteChain => 'Delete chain';

  @override
  String get emberRuleBuilderPageRuleBuilder => 'Rule builder';

  @override
  String get emberRuleBuilderPageRuleName => 'Rule name';

  @override
  String get emberRuleBuilderPageSendMatchesTo => 'Send matches to';

  @override
  String get emberRuleBuilderPageThisRuleTargetsBypass =>
      'This rule targets Bypass WARP, but the WARP overlay is off, so the rule is inactive and is not sent to the core.';

  @override
  String get emberRuleBuilderPageBlockHttpsSvcbLookups =>
      'Block HTTPS/SVCB lookups';

  @override
  String get emberRuleBuilderPageNotSupportedByThe =>
      'Not supported by the Xray core yet — HTTPS/SVCB queries cannot be filtered per rule.';

  @override
  String get emberRuleBuilderPageCompiledRules => 'Compiled rules';

  @override
  String get emberRuleBuilderPageNoConditionsYetThis =>
      'No conditions yet — this rule matches nothing.';

  @override
  String get emberRuleBuilderPageAllAnd => 'All (AND)';

  @override
  String get emberRuleBuilderPageAnyOr => 'Any (OR)';

  @override
  String get emberRuleBuilderPageNot => 'NOT';

  @override
  String get emberRuleBuilderPageAddCondition => 'Add condition';

  @override
  String get emberRuleBuilderPageAddGroup => 'Add group';

  @override
  String get emberRuleBuilderPageRemoveCondition => 'Remove condition';

  @override
  String get emberDnsPresetsPageDnsPresets => 'DNS presets';

  @override
  String get emberDnsPresetsPageTapAPresetTo =>
      'Tap a preset to fill the remote DNS field. Providers with a published DoH address fill that URL; the rest fill both addresses. Nothing changes until you tap, and the field itself stays editable for your own value.';

  @override
  String get emberDnsPresetsPageTapAPresetTo2 =>
      'Tap a preset to fill the local DNS field with its first address. Nothing changes until you tap, and the field itself stays editable for your own value.';

  @override
  String get emberDnsPresetsPageProbedThroughTheCurrent =>
      'Probed through the current connection.';

  @override
  String get emberDnsPresetsPageProbedDirectlyNoConnection =>
      'Probed directly — no connection is up.';

  @override
  String get emberDnsPresetsPageAntiSanctionsResolversRun =>
      'Anti-sanctions resolvers run from inside Iran. They answer on Iranian networks; the private 10.202 addresses never answer from abroad.';

  @override
  String get emberDnsttSettingsPageFillInTheResolver =>
      'Fill in the resolver, the tunnel domain and a valid server public key (64 hex digits) first.';

  @override
  String get emberDnsttSettingsPageTheDnsttClientIs =>
      'The DNSTT client is not available in this build.';

  @override
  String emberDnsttSettingsPageClientRunningListeningOn(String latDigits) {
    return 'Client running — listening on 127.0.0.1:$latDigits.';
  }

  @override
  String get emberDnsttSettingsPageClientIsStarting => 'Client is starting…';

  @override
  String get emberDnsttSettingsPageClientStoppedUnexpectedly =>
      'Client stopped unexpectedly.';

  @override
  String get emberDnsttSettingsPageClientIsNotRunning =>
      'Client is not running. It starts with the next V2Ray session while DNSTT is the underlay.';

  @override
  String get emberDnsttSettingsPageHowDnsttWorks => 'How DNSTT works';

  @override
  String emberDnsttSettingsPageDnsttTunnelsThroughDns(String latDigits) {
    return 'DNSTT tunnels through DNS queries to your own server. A dnstt-server must run there with the same tunnel domain and key, forwarding to a SOCKS proxy on that server — the client alone does nothing. Ember runs the client on 127.0.0.1:$latDigits and dials the V2Ray session through it.';
  }

  @override
  String get emberDnsttSettingsPageResolverTransport => 'Resolver transport';

  @override
  String get emberDnsttSettingsPageDnsOverHttps => 'DNS over HTTPS';

  @override
  String get emberDnsttSettingsPageDnsOverTls => 'DNS over TLS';

  @override
  String get emberDnsttSettingsPagePlainUdpDns => 'Plain UDP DNS';

  @override
  String get emberDnsttSettingsPageTunnelDomain => 'Tunnel domain';

  @override
  String get emberDnsttSettingsPageServerPublicKey => 'Server public key';

  @override
  String get emberDnsttSettingsPage64HexDigitsFrom =>
      '64 hex digits, from dnstt-server -gen-key';

  @override
  String get emberDnsttSettingsPageThePublicKeyIs =>
      'The public key is required — the client refuses to start without it.';

  @override
  String get emberDnsttSettingsPagePublicKeyLooksValid =>
      'Public key looks valid.';

  @override
  String get emberDnsttSettingsPageNotAValidKey =>
      'Not a valid key yet: it must be exactly 64 hex digits.';

  @override
  String get emberDnsttSettingsPageClientLogCopied => 'Client log copied';

  @override
  String get emberDnsttSettingsPageCopy => 'Copy';

  @override
  String get emberDnsttSettingsPageReadyTheNextV2ray =>
      'Ready: the next V2Ray session with the DNSTT underlay will start this client.';

  @override
  String get emberDnsttSettingsPageFillInAllThree =>
      'Fill in all three server fields to use the DNSTT underlay.';

  @override
  String get emberSniSpoofPageForADomainIn =>
      'For a domain in this list, the sing-box engine sends a fake TLS hello with the decoy name before the real handshake, so a filter that reads the name sees the decoy. The rule covers the domain and its subdomains. It applies to configs the sing-box engine serves (TUIC, AnyTLS, Snell, Naive and diverted configs).';

  @override
  String get emberSniSpoofPageNoRulesYetAdd =>
      'No rules yet. Add one — a domain a filter blocks by name, and a harmless name to show it instead.';

  @override
  String get emberSniSpoofPageCoreDefaultMethod => 'Core default method';

  @override
  String emberSniSpoofPageMethod(String value) {
    return 'Method: $value';
  }

  @override
  String get emberSniSpoofPageDomainEGExample => 'Domain (e.g. example.com)';

  @override
  String get emberSniSpoofPageDecoyNameEG =>
      'Decoy name (e.g. cdn.example.net)';

  @override
  String get emberSniSpoofPageCoreDefault => 'Core default';

  @override
  String get emberOlcrtcSettingsPageThatIsNotA =>
      'That is not a complete olcrtc:// link — it needs a provider, a transport, a room and the 64-hex key.';

  @override
  String get emberOlcrtcSettingsPageLinkAppliedReviewAnd =>
      'Link applied — review and save.';

  @override
  String get emberOlcrtcSettingsPageFillInTheRoom =>
      'Fill in the room and a valid key first.';

  @override
  String get emberOlcrtcSettingsPageOlcrtcLinkCopied => 'olcrtc:// link copied';

  @override
  String get emberOlcrtcSettingsPageFillInTheRoom2 =>
      'Fill in the room and a valid shared key (64 hex digits) first.';

  @override
  String get emberOlcrtcSettingsPageFullRoomUrlE =>
      'Full room URL, e.g. https://meet.jit.si/myroom';

  @override
  String get emberOlcrtcSettingsPageRoomIdOrLink =>
      'Room ID or link from Telemost';

  @override
  String get emberOlcrtcSettingsPageRoomIdFromWbstream =>
      'Room ID from WBStream';

  @override
  String get emberOlcrtcSettingsPageTheOlcrtcClientIs =>
      'The OLCRTC client is not available in this build.';

  @override
  String emberOlcrtcSettingsPageClientRunningTheCall(String latDigits) {
    return 'Client running — the call link is up, listening on 127.0.0.1:$latDigits.';
  }

  @override
  String get emberOlcrtcSettingsPageClientIsStartingJoining =>
      'Client is starting (joining the call)…';

  @override
  String get emberOlcrtcSettingsPageClientIsNotRunning =>
      'Client is not running. It starts with the next V2Ray session while OLCRTC is the underlay.';

  @override
  String get emberOlcrtcSettingsPageHowOlcrtcWorks => 'How OLCRTC works';

  @override
  String emberOlcrtcSettingsPageOlcrtcHidesTheTunnel(String latDigits) {
    return 'OLCRTC hides the tunnel inside a video call. This phone and your server both join the same call room with the same shared key, and the traffic rides the call\'s data/video channels, encrypted end to end. An olcrtc server (the same program in srv mode) must run on your host — the client alone does nothing. Ember runs the client on 127.0.0.1:$latDigits and dials the V2Ray session through it. Jitsi + Data channel is upstream\'s recommended combination.';
  }

  @override
  String get emberOlcrtcSettingsPageShareLink => 'Share link';

  @override
  String get emberOlcrtcSettingsPageOlcrtcLink => 'olcrtc:// link';

  @override
  String get emberOlcrtcSettingsPagePasteALinkTo =>
      'Paste a link to fill the form below';

  @override
  String get emberOlcrtcSettingsPageApplyLink => 'Apply link';

  @override
  String get emberOlcrtcSettingsPageCopyMyLink => 'Copy my link';

  @override
  String get emberOlcrtcSettingsPageCopyBuildsTheLink =>
      'Copy builds the link from the values in this form.';

  @override
  String get emberOlcrtcSettingsPageYandexTelemost => 'Yandex Telemost';

  @override
  String get emberOlcrtcSettingsPageDataChannel => 'Data channel';

  @override
  String get emberOlcrtcSettingsPageVp8VideoChannel => 'VP8 video channel';

  @override
  String get emberOlcrtcSettingsPageSeiVideoChannel => 'SEI video channel';

  @override
  String get emberOlcrtcSettingsPageVideoChannelQrTile =>
      'Video channel (QR/tile)';

  @override
  String get emberOlcrtcSettingsPageSharedKey => 'Shared key';

  @override
  String get emberOlcrtcSettingsPage64HexDigitsSame =>
      '64 hex digits, same as the server';

  @override
  String get emberOlcrtcSettingsPageTheSharedKeyIs =>
      'The shared key is required — the client refuses to start without it. Generate one with: openssl rand -hex 32';

  @override
  String get emberOlcrtcSettingsPageSharedKeyLooksValid =>
      'Shared key looks valid.';

  @override
  String get emberOlcrtcSettingsPageProviderTokenOptional =>
      'Provider token (optional)';

  @override
  String get emberOlcrtcSettingsPageOnlyForAccountsThat =>
      'Only for accounts that issue one (WBStream)';

  @override
  String get emberOlcrtcSettingsPageResolverForTheCall =>
      'Resolver for the call service';

  @override
  String get emberOlcrtcSettingsPageVp8Channel => 'VP8 channel';

  @override
  String get emberOlcrtcSettingsPageFpsBlankDefault => 'FPS (blank = default)';

  @override
  String get emberOlcrtcSettingsPageFramesPerTickBlank =>
      'Frames per tick (blank = default)';

  @override
  String get emberOlcrtcSettingsPageSeiChannel => 'SEI channel';

  @override
  String get emberOlcrtcSettingsPageFragmentSizeBytesBlank =>
      'Fragment size, bytes (blank = default)';

  @override
  String get emberOlcrtcSettingsPageAckTimeoutMsBlank =>
      'ACK timeout, ms (blank = default)';

  @override
  String get emberOlcrtcSettingsPageVideoChannel => 'Video channel';

  @override
  String get emberOlcrtcSettingsPageWidthPxBlankDefault =>
      'Width, px (blank = default)';

  @override
  String get emberOlcrtcSettingsPageHeightPxBlankDefault =>
      'Height, px (blank = default)';

  @override
  String get emberOlcrtcSettingsPageCodecQrcodeOrTile =>
      'Codec: qrcode or tile (blank = default)';

  @override
  String get emberOlcrtcSettingsPageQrFragmentSizeBlank =>
      'QR fragment size (blank = default)';

  @override
  String get emberOlcrtcSettingsPageQrRecoveryLowMedium =>
      'QR recovery: low/medium/high/highest';

  @override
  String get emberOlcrtcSettingsPageTileSizePxTile =>
      'Tile size, px (tile only)';

  @override
  String get emberOlcrtcSettingsPageTileParityTileOnly =>
      'Tile parity % (tile only)';

  @override
  String get emberOlcrtcSettingsPageReadyTheNextV2ray =>
      'Ready: the next V2Ray session with the OLCRTC underlay will start this client.';

  @override
  String get emberOlcrtcSettingsPageFillInTheRoom3 =>
      'Fill in the room and the shared key to use the OLCRTC underlay.';

  @override
  String get emberIranPages2147ConfigsCutByThe =>
      'Configs cut by the quarantine rule or the ping sweep live here — disabled, never deleted. Restoring one clears its strike count; it can connect again immediately.';

  @override
  String get emberIranPages2147NothingIsQuarantined =>
      'Nothing is quarantined.';

  @override
  String get emberIranPages2147Restore => 'RESTORE';

  @override
  String get emberIranPages2147TlsHandshakeCompleted =>
      'TLS handshake completed';

  @override
  String emberIranPages2147NoAnswer(String value) {
    return 'No answer ($value)';
  }

  @override
  String get emberIranPages2147HandshakeFailed => 'Handshake failed';

  @override
  String emberIranPages2147ProbingCandidateFronts(String length) {
    return 'Probing $length candidate fronts…';
  }

  @override
  String emberIranPages2147OfFrontsAnsweredA(String pass, String length) {
    return '$pass of $length fronts answered a TLS handshake on this network. Tap a passer to copy it — paste it as a config\'s SNI in its editor.';
  }

  @override
  String get emberIranPages2147OnWhitelistStyleFiltering =>
      'On whitelist-style filtering, only approved names pass. This scan tries a real TLS handshake with each candidate front FROM this network and ranks the ones that answer.';

  @override
  String get emberIranPages2147RunScan => 'RUN SCAN';

  @override
  String emberIranPages2147CopiedPasteItAs(String host) {
    return '$host copied — paste it as the SNI in a config\'s editor.';
  }

  @override
  String get emberIranPages2147Blocked => 'Blocked';

  @override
  String get emberIranPages2147RealRequest => 'real request';

  @override
  String get emberIranPages2147DnsResolvesTheServer =>
      'DNS resolves the server name';

  @override
  String emberIranPages2147DidNotResolve(String address) {
    return '$address did not resolve.';
  }

  @override
  String emberIranPages2147ResolvedTo(String address, String address2) {
    return '$address resolved to $address2.';
  }

  @override
  String get emberIranPages2147WalksTheRunningTunnel =>
      'Walks the running tunnel rung by rung and names the remedy for the first rung that fails.';

  @override
  String get emberIranPages2147WalksTheSelectedConfig =>
      'Walks the selected config rung by rung — DNS, TCP, TLS, first request — and names the remedy for the first rung that fails.';

  @override
  String get emberIranPages2147RunDiagnosis => 'RUN DIAGNOSIS';

  @override
  String emberIranPages2147Remedy(String remedy) {
    return 'Remedy: $remedy';
  }

  @override
  String emberAutomationPagesEngine(String m) {
    return 'Engine $m';
  }

  @override
  String get emberAutomationPagesAtLeastOneEngine =>
      'At least one engine must stay in the chain.';

  @override
  String get emberAutomationPagesCrossEngineFallback => 'Cross-engine fallback';

  @override
  String get emberAutomationPagesWhenTheSelectedEngine =>
      'When the selected engine cannot connect, try the next engine in this order automatically';

  @override
  String get emberAutomationPagesTheChainOnlyAdvances =>
      'The chain only advances when a connect FAILS. A tunnel that connects and later drops is handled by auto-reconnect and the kill switch, not by the chain. Each engine gets its own bounded try; the run stops at the first engine that connects.';

  @override
  String get emberAutomationPagesMoveUp => 'Move up';

  @override
  String get emberAutomationPagesMoveDown => 'Move down';

  @override
  String get emberAutomationPagesEnginesInTheChain => 'Engines in the chain';

  @override
  String get emberAutomationPagesConnectByItselfWhen =>
      'Connect by itself when a trigger fires below';

  @override
  String get emberAutomationPagesAfterAReboot => 'After a reboot';

  @override
  String get emberAutomationPagesConnectsWhenTheApp =>
      'Connects when the app next runs after the phone restarts (Android cannot start a VPN before that)';

  @override
  String get emberAutomationPagesOnUntrustedWiFi => 'On untrusted Wi-Fi';

  @override
  String get emberAutomationPagesAWiFiNetwork =>
      'A Wi-Fi network not in the trusted list below counts as untrusted; a network whose name Android does not expose counts as untrusted too';

  @override
  String get emberAutomationPagesOnNetworkChange => 'On network change';

  @override
  String get emberAutomationPagesWhenThePhoneMoves =>
      'When the phone moves to a different network and nothing is connected. Suppressed on trusted Wi-Fi; mobile-data changes count too.';

  @override
  String get emberAutomationPagesTrustedWiFiNetworks =>
      'Trusted Wi-Fi networks';

  @override
  String get emberAutomationPagesWiFiNameSsid => 'Wi-Fi name (SSID)';

  @override
  String get emberAutomationPagesTheChecksCouldNot =>
      'The checks could not run on this network.';

  @override
  String get emberAutomationPagesMeasuresHowThisNetwork =>
      'Measures how this network treats traffic: UDP, DNS answers, TLS names (SNI) and IPv6. Read-only — nothing is changed.';

  @override
  String get emberAutomationPagesRetryChecks => 'Retry checks';

  @override
  String get emberAutomationPagesRunChecks => 'Run checks';

  @override
  String get emberAppLockRalysndEmberIsLocked => 'Ralysnd Ember is locked';

  @override
  String emberAppLockTooManyWrongPins(String _cooldownLeft) {
    return 'Too many wrong PINs — wait $_cooldownLeft s';
  }

  @override
  String get emberAppLockWrongPinTryAgain => 'Wrong PIN — try again';

  @override
  String get emberAppLockEnterYourPin4 =>
      'Enter your PIN (4–6 digits) to continue';

  @override
  String get emberAppLockConfirmPin => 'Confirm PIN';

  @override
  String emberAppLockDigit(String key) {
    return 'Digit $key';
  }

  @override
  String get emberAppLockUseFingerprintOrFace => 'Use fingerprint or face';

  @override
  String get emberAppLockBiometricDidnTMatch =>
      'Biometric didn\'t match — enter your PIN';

  @override
  String get emberAppLockIfYouForgetThe =>
      'If you forget the PIN, reinstalling the app clears it — your configs live in the app data and are removed with it.';

  @override
  String get emberAppLockTheCurrentPinIs =>
      'The current PIN is wrong — too many attempts; wait for the lock cooldown to pass.';

  @override
  String get emberAppLockTheCurrentPinIs2 => 'The current PIN is wrong.';

  @override
  String get emberAppLockAPinAskedWhen =>
      'A PIN asked when the app opens. It keeps casual hands out of the app — it is not a vault: anyone with the phone and enough time can clear the app\'s data and start over. Only the PIN\'s hash is stored, never the PIN. Fingerprint or face unlock is available below once a PIN is set — the PIN always still works if biometrics fail.';

  @override
  String get emberAppLockCurrentPin => 'Current PIN';

  @override
  String get emberAppLockNewPin46 => 'New PIN (4–6 digits)';

  @override
  String get emberAppLockPin46Digits => 'PIN (4–6 digits)';

  @override
  String get emberAppLockChangePin => 'Change PIN';

  @override
  String get emberAppLockSetPin => 'Set PIN';

  @override
  String get emberAppLockTooManyWrongPins2 =>
      'Too many wrong PINs — wait for the lock cooldown to pass.';

  @override
  String get emberAppLockAPinIs4 => 'A PIN is 4 to 6 digits, digits only.';

  @override
  String get emberAppLockPinSetItIs =>
      'PIN set. It is asked when the app opens.';

  @override
  String get emberAppLockRemovePin => 'Remove PIN';

  @override
  String get emberAppLockAppLockRemoved => 'App lock removed.';

  @override
  String get emberAppLockBiometricUnlock => 'Biometric unlock';

  @override
  String get emberAppLockCheckingThisDevice => 'Checking this device…';

  @override
  String get emberAppLockFingerprintOrFaceInstead =>
      'Fingerprint or face instead of the PIN when the app opens. The PIN always still works.';

  @override
  String get emberAppLockBiometricsArenTAvailable =>
      'Biometrics aren\'t available on this device — set up a fingerprint or face in Android Settings first.';

  @override
  String get emberAetherPagesWarpInWarp => 'WARP in WARP';

  @override
  String get emberAetherPagesMasqueInMasque => 'MASQUE in MASQUE';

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
    return 'Endpoint $server$value';
  }

  @override
  String get emberAetherPagesIdentityReadyTheEngine =>
      'Identity ready — the engine scans and picks an endpoint when it connects.';

  @override
  String get emberAetherPagesNoIdentityYetThe =>
      'No identity yet — the first connect registers one (free and anonymous).';

  @override
  String emberAetherPagesObfuscation(String profile) {
    return 'Obfuscation: $profile';
  }

  @override
  String emberAetherPagesMostProbesFailedWith(String probeTopReason) {
    return 'Most probes failed with: $probeTopReason';
  }

  @override
  String get emberAetherPagesTheEngineStillReports =>
      'The engine still reports this session up, but repeated checks through it are failing — the tunnel may have stopped carrying traffic.';

  @override
  String get emberAetherPagesDeepSearch => 'Deep search';

  @override
  String get emberAetherPagesExitUnverified => 'Exit unverified';

  @override
  String get emberAetherPagesWarp => 'WARP ?';

  @override
  String get emberAetherPagesTheTunnelIsCarrying =>
      'The tunnel is carrying your traffic, but the exit check did not answer, so the exit is not confirmed as WARP.';

  @override
  String emberAetherPagesLastCheck(String error) {
    return 'Last check: $error';
  }

  @override
  String get emberAetherPagesTheEngineReportedAn =>
      'The engine reported an error — the detail is in the engine log.';

  @override
  String get emberAetherPagesShowAll => 'Show all';

  @override
  String get emberAetherPagesRegisterBothWarpSlots =>
      'Register both WARP slots, scan their endpoints and pin the winners in one go.';

  @override
  String get emberAetherPagesQuickStartRunning => 'Quick start running…';

  @override
  String get emberAetherPagesQuickStart => 'Quick start';

  @override
  String get emberAetherPagesQuickStartFinished => 'Quick start finished';

  @override
  String get emberAetherPagesQuickStartCouldNot => 'Quick start could not run';

  @override
  String get emberAetherPagesCloudflareWarp2 => 'Cloudflare WARP';

  @override
  String get emberAetherPagesWarpRunsOverWireguard =>
      'WARP runs over WireGuard — there is no carrier transport to choose for this slot.';

  @override
  String get emberAetherPagesScanProfile => 'Scan profile';

  @override
  String get emberAetherPagesNoiseProfile => 'Noise profile';

  @override
  String get emberAetherPagesAddressFamily => 'Address family';

  @override
  String emberAetherPagesPinnedEndpoint(String peer) {
    return 'Pinned endpoint $peer';
  }

  @override
  String emberAetherPagesBestEndpoint(String server, String value) {
    return 'Best endpoint: $server$value';
  }

  @override
  String get emberAetherPagesTheScanFinished => 'The scan finished';

  @override
  String get emberAetherPagesTheScanFailed => 'The scan failed';

  @override
  String get emberAetherPagesPinScannedEndpoint => 'Pin scanned endpoint';

  @override
  String get emberAetherPagesTheRegisteredWarpIdentity =>
      'The registered WARP identity is discarded. The next connect registers a fresh one.';

  @override
  String get emberAetherPagesIdentityClearedTheNext =>
      'Identity cleared — the next connect registers a fresh one';

  @override
  String get emberAetherPagesProtocol => 'Protocol';

  @override
  String get emberAetherPagesCloudflareWarpOverWireguard =>
      'Cloudflare WARP over WireGuard, scanned endpoints.';

  @override
  String get emberAetherPagesTwoNestedWarpTunnels =>
      'Two nested WARP tunnels — the inner one hides the outer one’s exit.';

  @override
  String get emberAetherPagesTwoNestedMasqueTunnels =>
      'Two nested MASQUE tunnels on the one carrier — a different exit address.';

  @override
  String get emberAetherPagesCloudflareWarpOverMasque =>
      'Cloudflare WARP over MASQUE (HTTP/3 or HTTP/2), with the firewall noise profile.';

  @override
  String get emberAetherPagesTransport => 'Transport';

  @override
  String get emberAetherPagesRemembersTheCarrierThat =>
      'Remembers the carrier that worked on this network — HTTP/2 where that is what connected, HTTP/3 otherwise.';

  @override
  String get emberAetherPagesFragmentTheHttp2 =>
      'Fragment the HTTP/2 handshake';

  @override
  String get emberAetherPagesKeepaliveSeconds => 'Keepalive (seconds)';

  @override
  String get emberAetherPagesResetIdentities => 'Reset identities';

  @override
  String get emberAetherPagesResetIdentities2 => 'Reset identities?';

  @override
  String get emberAetherPagesTheRegisteredIdentitiesAre =>
      'The registered identities are discarded. The next connect registers fresh ones.';

  @override
  String get emberAetherPagesIdentitiesClearedTheNext =>
      'Identities cleared — the next connect registers fresh ones';

  @override
  String get emberAetherPagesEchEncryptedClientHello =>
      'ECH (Encrypted Client Hello)';

  @override
  String get emberAetherPagesHandedToTheEngine =>
      'Handed to the engine as-is. Leave empty for the engine default.';

  @override
  String get emberAetherPagesEngineDefault => 'Engine default';

  @override
  String get emberAetherPagesWarpOptions => 'WARP options';

  @override
  String get emberAetherPagesMasqueOptions => 'MASQUE options';

  @override
  String get emberAetherPagesFragmentAppliesWhenA =>
      'Fragment applies when a fixed HTTP/2 transport is chosen — Auto walks its own ladder.';

  @override
  String get emberAetherPagesCustomValueSet => 'Custom value set';

  @override
  String get emberAetherPagesEdit => 'Edit';

  @override
  String get emberAetherPagesCleanIpScanner => 'Clean-IP scanner';

  @override
  String get emberAetherPagesFindACloudflareEdge =>
      'Find a Cloudflare edge that answers from this network and pin it as this engine\'s endpoint.';

  @override
  String get emberAetherPagesOpenTheCfScanner => 'Open the CF scanner';

  @override
  String get emberAetherPagesEmberwarpProfile => 'EmberWarp profile';

  @override
  String get emberAetherPagesADifferentSlotThe =>
      'A different slot: the standalone EmberWarp card and the V2Ray underlay. Its settings live on their own page.';

  @override
  String get emberAetherPagesOpenEmberwarpSettings => 'Open EmberWarp settings';

  @override
  String get emberAetherPagesWarpEndpoints => 'WARP endpoints';

  @override
  String emberAetherPagesCurrentEndpoint(String server, String value) {
    return 'Current endpoint: $server$value';
  }

  @override
  String emberAetherPagesLastScanPicked(String server, String value) {
    return 'Last scan picked $server$value';
  }

  @override
  String get emberAetherPagesNoEndpointYetThe =>
      'No endpoint yet — the engine scans Cloudflare’s edge when it connects, and keeps the fastest that carries traffic.';

  @override
  String emberAetherPagesScanningTriesModeOver(
    String _scanLabel,
    String value,
    String value2,
  ) {
    return 'Scanning tries $_scanLabel mode over $value$value2.';
  }

  @override
  String get emberAetherPagesScanNow => 'Scan now';

  @override
  String emberAetherPagesBestEndpoint2(String server) {
    return 'Best endpoint: $server';
  }

  @override
  String get emberAetherPagesDisconnectBeforeScanning =>
      'disconnect before scanning';

  @override
  String get emberAetherPagesDisconnectBeforeScanning2 =>
      'Disconnect before scanning';

  @override
  String get emberAetherPagesPinThisEndpoint => 'Pin this endpoint';

  @override
  String get emberAetherPagesUnpinEndpoint => 'Unpin endpoint';

  @override
  String get emberAetherPagesCloudflareWarpFree => 'Cloudflare WARP • free';

  @override
  String get emberAetherPagesNoAccountTheEngine =>
      'No account — the engine registers an anonymous WARP identity on this device and keeps it. The identity lives on this device only: it cannot be exported or transferred, and a new device registers a fresh one.';

  @override
  String get emberAetherPagesIdentityRegisteredOnThis =>
      'Identity: registered on this device';

  @override
  String get emberAetherPagesIdentityNotRegisteredYet =>
      'Identity: not registered yet';

  @override
  String emberAetherPagesExit(String value, String value2, String value3) {
    return 'Exit: $value$value2$value3';
  }

  @override
  String get emberAssistantPageAssistantReadsAreOn =>
      'Assistant reads are ON: an assistant may run the checks below.';

  @override
  String get emberAssistantPageAssistantReadsAreOff =>
      'Assistant reads are OFF: an assistant cannot check anything. Turn on \"Assistant can check\" in Settings to allow it.';

  @override
  String get emberAssistantPageAssistantChangesAreOn =>
      'Assistant changes are ON: an assistant may switch the exit.';

  @override
  String get emberAssistantPageAssistantChangesAreOff =>
      'Assistant changes are OFF: an assistant cannot switch the exit. Turn on \"Assistant can switch exits\" in Settings to allow it.';

  @override
  String get emberAssistantPageHostToCheck => 'Host to check';

  @override
  String get emberAssistantPageCheckAddress => 'Check address';

  @override
  String emberAssistantPageThroughTheTunnel(String value) {
    return 'Through the tunnel: $value';
  }

  @override
  String emberAssistantPageDirect(String value) {
    return 'Direct: $value';
  }

  @override
  String get emberAssistantPageExitInfo => 'Exit info';

  @override
  String get emberAssistantPageNoExits => 'No exits.';

  @override
  String get emberAssistantPageListExits => 'List exits';

  @override
  String emberBatteryReportMin(String minutes) {
    return '$minutes min';
  }

  @override
  String emberBatteryReportH(String hours) {
    return '$hours h';
  }

  @override
  String emberBatteryReportHMin(String hours, String rest) {
    return '$hours h $rest min';
  }

  @override
  String get emberBatteryReportBatteryUsage => 'Battery usage';

  @override
  String get emberBatteryReportAndroidDoesNotTell =>
      'Android does not tell an app how much battery the app itself used. What this report measures is the device\'s battery level when each session started and ended — since Ember runs one engine at a time, that drain is attributed to the engine that was connected. The screen, other apps and the radios share the same window, so treat these numbers as an estimate for comparing engines, not a meter reading.';

  @override
  String get emberBatteryReportNoSessionsRecordedYet =>
      'No sessions recorded yet. Sessions of 30 seconds or longer are recorded while this report is on.';

  @override
  String get emberBatteryReportClearHistory => 'Clear history';

  @override
  String emberBatteryReportSessionConnected(
    String sessions,
    String value,
    String formatBatteryDuration,
  ) {
    return '$sessions session$value · $formatBatteryDuration connected';
  }

  @override
  String get emberBatteryReportBatteryLevelWasNot =>
      'Battery level was not readable for these sessions.';

  @override
  String emberBatteryReportBatteryGainedInThese(String value, String value2) {
    return 'Battery gained in these windows: +$value% (the device was charging)$value2';
  }

  @override
  String emberBatteryReportBatteryDrainedInThese(
    String drainedPct,
    String value,
  ) {
    return 'Battery drained in these windows: $drainedPct%$value';
  }

  @override
  String emberDailyReportPageProblemsRecordedTodayThe(
    String year,
    String value,
    String value2,
  ) {
    return 'Problems recorded today ($year-$value-$value2). The journal keeps a rolling 7 days and never records addresses, links or credentials — only what kind of problem, on which named config, and why.';
  }

  @override
  String get emberDailyReportPageSendProblemReport => 'Send problem report';

  @override
  String get emberDailyReportPageEmberProblemReport => 'Ember problem report';

  @override
  String get emberDailyReportPageNoProblemsRecordedToday =>
      'No problems recorded today.';

  @override
  String get emberDailyReportPageShareReport => 'Share report';

  @override
  String get emberDailyReportPageEmberDailyProblemReport =>
      'Ember daily problem report';

  @override
  String get emberDailyReportPageChasingAProblemRight =>
      'Chasing a problem right now? Collect detailed logs for 10 minutes: the core log level goes to debug (from the next connect) while the journal records, then send the report above.';

  @override
  String get emberDailyReportPageCollectDetailedLogsFor =>
      'Collect detailed logs for 10 minutes';

  @override
  String emberDailyReportPageDetailedLoggingOnLeft(String mmss) {
    return 'Detailed logging on — $mmss left. Reproduce the problem now; its events land in the report.';
  }

  @override
  String get emberDailyReportPageSendReportNow => 'Send report now';

  @override
  String get emberDiagnosticsQrDialogNoLocalNetworkAddress =>
      'No local network address was found.';

  @override
  String get emberDiagnosticsQrDialogTheDiagnosticsServerCould =>
      'The diagnostics server could not start.';

  @override
  String get emberDiagnosticsQrDialogPullDiagnostics => 'Pull diagnostics';

  @override
  String get emberDiagnosticsQrDialogScanThisCodeFrom =>
      'Scan this code from another device on the same network to pull the problem report. The report includes your profile names and failure reasons (never raw logs, addresses or passwords), and it is shared over the local network in clear text while this dialog is open — for at most 4 downloads or 10 minutes.';

  @override
  String get emberDiagnosticsQrDialogClose => 'Close';

  @override
  String get emberEffectiveJsonPageWhatTheCoreActually =>
      'What the core actually runs for this profile, diffed against what is stored.';

  @override
  String get emberEffectiveJsonPageChangesNone => 'Changes: none';

  @override
  String emberEffectiveJsonPageChanges(String length) {
    return 'Changes ($length)';
  }

  @override
  String get emberEffectiveJsonPageTheEffectiveConfigMatches =>
      'The effective config matches the stored JSON field for field.';

  @override
  String get emberEffectiveJsonPageEffectiveConfig => 'Effective config';

  @override
  String get emberEffectiveJsonPageStoredProfileJson => 'Stored profile JSON';

  @override
  String emberEffectiveJsonPageFrom(String summarizeChangeValue) {
    return 'from: $summarizeChangeValue';
  }

  @override
  String emberEffectiveJsonPageTo(String summarizeChangeValue) {
    return 'to: $summarizeChangeValue';
  }

  @override
  String emberEffectiveJsonPageReason(String reason) {
    return 'reason: $reason';
  }

  @override
  String get emberAccountsAccountsAreSavedBut =>
      'Accounts are saved, but all are turned off';

  @override
  String get emberAccountsTheMozillaCoreIs =>
      'The Mozilla core is not ready yet — try again in a moment.';

  @override
  String get emberAccountsTurnedOff => 'Turned off';

  @override
  String emberAccountsRemoveTheAccountSigns(String email) {
    return 'Remove $email? The account signs out on this device.';
  }

  @override
  String get emberAccountsTurnOff => 'Turn off';

  @override
  String get emberAccountsTurnOn => 'Turn on';

  @override
  String get emberAccountsQuotaNotReadYet =>
      'Quota not read yet — refresh it from the ⋯ menu.';

  @override
  String get emberAccountsUnlimitedPlan => 'Unlimited plan';

  @override
  String emberAccountsOfUsed(
    String fmtGigabytes,
    String fmtGigabytes2,
    String value,
  ) {
    return '$fmtGigabytes of $fmtGigabytes2 used$value';
  }

  @override
  String get emberAccountsARefreshOfThis =>
      'A refresh of this subscription can bring removed configs back.';

  @override
  String emberAccountsRemovedConfig(String latDigits, String value) {
    return 'Removed $latDigits config$value';
  }

  @override
  String emberAccountsDeleteAndRemoveIts(String name) {
    return 'Delete \"$name\" and remove its configs? This cannot be undone.';
  }

  @override
  String get emberAccountsSubscriptionUrlCopied => 'Subscription URL copied';

  @override
  String get emberAccountsThisGroupHasNo =>
      'This group has no configs to export';

  @override
  String emberAccountsExportedToTheClipboard(String latDigits, String value) {
    return 'Exported $latDigits $value to the clipboard';
  }

  @override
  String emberAccountsAllSubscriptionsUpdated(String latDigits) {
    return 'All $latDigits subscriptions updated';
  }

  @override
  String emberAccountsUpdatedFailed(String latDigits, String latDigits2) {
    return '$latDigits updated, $latDigits2 failed';
  }

  @override
  String get emberAccountsAdd => '+ Add';

  @override
  String get emberAccountsUpdatedJustNow => 'Updated just now';

  @override
  String emberAccountsUpdatedMinAgo(String latDigits) {
    return 'Updated $latDigits min ago';
  }

  @override
  String emberAccountsUpdatedHAgo(String latDigits) {
    return 'Updated $latDigits h ago';
  }

  @override
  String emberAccountsUpdatedDAgo(String latDigits) {
    return 'Updated $latDigits d ago';
  }

  @override
  String emberAccountsNodes(String latDigits) {
    return '$latDigits nodes';
  }

  @override
  String get emberAccountsKeepOnlyTheFastestu2026 => 'Keep only the fastest…';

  @override
  String get emberAccountsShareAsQrCode => 'Share as QR code';

  @override
  String get emberAccountsEditSubscriptionu2026 => 'Edit subscription…';

  @override
  String get emberAccountsCopySubscriptionUrl => 'Copy subscription URL';

  @override
  String get emberAccountsExportThisGroup => 'Export this group…';

  @override
  String get emberAccountsNoWorkingNodesEvery =>
      'No working nodes — every tested config failed';

  @override
  String emberAccountsOfTestedNodesWorking(
    String latDigits,
    String latDigits2,
  ) {
    return '$latDigits of $latDigits2 tested nodes working';
  }

  @override
  String get emberAccountsExpiresToday => 'Expires today';

  @override
  String emberAccountsOfUsedLeft(
    String fmtBytes,
    String fmtBytes2,
    String fmtBytes3,
    String value,
  ) {
    return '$fmtBytes of $fmtBytes2 used · $fmtBytes3 left$value';
  }

  @override
  String get emberAccountsRunningLowRenewOr =>
      'Running low — renew or switch before it runs out.';

  @override
  String emberAccountsExpires(String value) {
    return 'Expires $value';
  }

  @override
  String get emberAccountsUpdate => 'Update';

  @override
  String get emberAccountsPrune => 'Prune';

  @override
  String get emberAccountsBalancer => 'Balancer';

  @override
  String get emberAccountsThisSubscriptionAddressUses =>
      'This subscription address uses plain http, not https. The address itself is a private key, and anyone on the network path — including the carrier — could read it and the configs it returns, or replace them. Add it only if you trust the network you are on.';

  @override
  String get emberAccountsEditSubscription => 'Edit subscription';

  @override
  String get emberAccountsAdvancedU25b4 => 'Advanced ▴';

  @override
  String get emberAccountsAdvancedU25be => 'Advanced ▾';

  @override
  String get emberAccountsDeviceIdHwidOnly =>
      'Device ID (HWID) — only if the panel asks for one';

  @override
  String get emberAccountsFallbackUrlTriedWhen =>
      'Fallback URL — tried when the main one fails';

  @override
  String get emberAccountsExtraHeadersOnePer =>
      'Extra headers — one per line, Name: value';

  @override
  String get emberAccountsCertificatePinSha256 =>
      'Certificate pin (SHA-256) — optional';

  @override
  String get emberAccountsProviderDnsForThis =>
      'Provider DNS — for this subscription\'s server names (optional)';

  @override
  String emberAccountsCertificateSha256(String offeredPin) {
    return 'Certificate SHA-256: $offeredPin';
  }

  @override
  String get emberAccountsTrustThisCertificateAnd =>
      'Trust this certificate and retry';

  @override
  String get emberAccountsSubscriptionUpdated => 'Subscription updated';

  @override
  String get emberAccountsFreeVerifiedPoolsV2go => 'Free verified pools (v2go)';

  @override
  String get emberAccountsPublicConfigsTheV2go =>
      'Public configs the v2go project live-tests every hour and republishes only while they carry traffic. The servers belong to unknown third parties — fine for getting online, never for anything private. Tap one to fill the form; nothing is added until you confirm.';

  @override
  String get emberAccountsV2goU2014 => 'v2go — ';

  @override
  String get emberAccountsSaveChanges => 'Save changes';

  @override
  String get emberAccountsEnterTheSubscriptionUrl =>
      'Enter the subscription URL first.';

  @override
  String get emberLogsPageLogs => 'Logs';

  @override
  String get emberLogsPageV2rayWireguard => 'V2Ray & WireGuard';

  @override
  String get emberLogsPageCoreLogTunnelLog =>
      'Core log, tunnel log and the native crash record';

  @override
  String get emberLogsPageSessionLogAndConnection =>
      'Session log and connection trail';

  @override
  String get emberLogsPageCoreLog => 'Core log';

  @override
  String get emberLogsPageDiagnosticsPull => 'Diagnostics pull';

  @override
  String get emberLogsPagePullDiagnosticsByQr => 'Pull diagnostics by QR code';

  @override
  String get emberLogsPageServeTheProblemReport =>
      'Serve the problem report on this network behind a one-time code — no raw logs';

  @override
  String get emberLogsPageIfTheAppOr =>
      'If the app or an engine misbehaves, the V2Ray & WireGuard log is the first place to look — it ends with the native crash record whenever one was written.';

  @override
  String get emberSyncPsiphonSettings => 'Psiphon settings';

  @override
  String get emberSyncTheSyncResponseIs =>
      'The sync response is too large to accept safely.';

  @override
  String get emberSyncGithubRejectedTheToken =>
      'GitHub rejected the token. Check it is a personal access token with the \"gist\" scope.';

  @override
  String get emberSyncTheSyncGistWas =>
      'The sync gist was not found. Push from the device that has your configs first.';

  @override
  String emberSyncGithubAnsweredWithAn(String status) {
    return 'GitHub answered with an error ($status).';
  }

  @override
  String get emberSyncPasteAGithubToken => 'Paste a GitHub token first.';

  @override
  String get emberSyncRalysndEmberEncryptedConfig =>
      'Ralysnd Ember — encrypted config sync';

  @override
  String get emberSyncCouldNotReachGithub =>
      'Could not reach GitHub. Check the connection and try again.';

  @override
  String get emberSyncNoSyncGistIs =>
      'No sync gist is set on this device yet. Push from another device first, or paste its gist id below.';

  @override
  String get emberSyncTheGistHoldsNo => 'The gist holds no Ember backup file.';

  @override
  String get emberSyncTheBackupCouldNot =>
      'The backup could not be opened — the sync password is wrong, or the file is damaged.';

  @override
  String get emberSyncSomethingWentWrongTry =>
      'Something went wrong. Try again.';

  @override
  String get emberSyncYourConfigsSubscriptionsAnd =>
      'Your configs, subscriptions and V2Ray settings, encrypted with a password only you know, stored in a secret gist in your own GitHub account. Push from one device, pull on another. The password is never stored; the token is kept in this device\'s secure keystore vault (build 2116) and sent only to api.github.com.';

  @override
  String get emberSyncOpenvpnProfilesPsiphonSettings =>
      'OpenVPN profiles, Psiphon settings and WARP/MASQUE options travel too. What never travels: OpenVPN usernames and passwords (they stay in each device\'s own vault), your Mozilla account, pass and core settings, Aether identity and scan results, the Lantern server list, the selected OpenVPN profile, traffic history, the battery log and the GitHub token.';

  @override
  String get emberSyncGithubTokenGistScope => 'GitHub token (gist scope)';

  @override
  String get emberSyncTheSecureVaultRefused =>
      'The secure vault refused this token — it is not saved and will be gone at the next launch. Paste it again.';

  @override
  String get emberSyncGistIdSetBy => 'Gist id (set by the first push)';

  @override
  String get emberSyncPasteAGistId => 'Paste a gist id to pull from it';

  @override
  String get emberSyncSyncPassword => 'Sync password';

  @override
  String get emberSyncTheSamePasswordOn => 'The same password on every device';

  @override
  String get emberSyncPushToGithub => 'Push to GitHub';

  @override
  String get emberSyncEnterASyncPassword => 'Enter a sync password first.';

  @override
  String get emberSyncTheSavedDataCould =>
      'The saved data could not be read, so nothing was pushed.';

  @override
  String get emberSyncPushedYourOtherDevices =>
      'Pushed. Your other devices can pull now.';

  @override
  String get emberSyncPullFromGithub => 'Pull from GitHub';

  @override
  String get emberSyncReplaceThisDeviceS => 'Replace this device\'s configs?';

  @override
  String get emberSyncPullingReplacesTheConfigs =>
      'Pulling replaces the configs, subscriptions and V2Ray settings on this device with the synced copy.';

  @override
  String get emberSyncPulledAndRestored => 'Pulled and restored.';

  @override
  String emberSyncPulledAndRestoredBut(String value) {
    return 'Pulled and restored — but these sections could not be applied: $value.';
  }

  @override
  String get emberSyncTheSyncedFileIs =>
      'The synced file is not a backup this build can read.';

  @override
  String emberSyncLastSync(String _syncStamp) {
    return 'Last sync: $_syncStamp';
  }

  @override
  String emberUpdaterBuild(String build) {
    return 'Build $build';
  }

  @override
  String emberUpdaterRelease(String tag) {
    return 'Release $tag';
  }

  @override
  String get emberUpdaterNotFound => 'Not Found';

  @override
  String get emberUpdaterNoUpdateInformationCame =>
      'No update information came back from GitHub. Try again later.';

  @override
  String get emberUpdaterThisAppSOwn =>
      'This app\'s own build number could not be read, so the check cannot say whether an update exists.';

  @override
  String get emberUpdaterCouldNotReachGithub =>
      'Could not reach GitHub. Check your connection and try again.';

  @override
  String get emberUpdaterGithubTookTooLong =>
      'GitHub took too long to answer. Try again.';

  @override
  String get emberUpdaterTheUpdateCheckFailed =>
      'The update check failed. Try again.';

  @override
  String get emberUpdaterFeedAnsweredWithAn => 'feed answered with an error';

  @override
  String get emberUpdaterFeedResponseTooLarge => 'feed response too large';

  @override
  String get emberUpdaterTheDownloadAddressWas =>
      'the download address was refused';

  @override
  String get emberUpdaterDownloadAnsweredWithAn =>
      'download answered with an error';

  @override
  String get emberUpdaterTheUpdateSDownload =>
      'The update\'s download address was not a GitHub address, so it was refused.';

  @override
  String get emberUpdaterTheDownloadGrewPast =>
      'The download grew past the release\'s size and was discarded.';

  @override
  String get emberUpdaterTheDownloadWasIncomplete =>
      'The download was incomplete — the part already fetched is kept, and Download will resume it.';

  @override
  String get emberUpdaterTheDownloadedUpdateDid =>
      'The downloaded update did not match the checksum the feed published for it, so it was discarded. Try again.';

  @override
  String get emberUpdaterTheDownloadedUpdateWas =>
      'The downloaded update was not signed with this app\'s release key, so it was discarded. It did not come from this app\'s releases.';

  @override
  String get emberUpdaterTheDownloadWasInterrupted =>
      'The download was interrupted. Check your connection and try again — the part already fetched is kept, and Download will resume it.';

  @override
  String get emberUpdaterTheDownloadStalledAnd =>
      'The download stalled and was stopped. The part already fetched is kept, and Download will resume it.';

  @override
  String get emberUpdaterTheDownloadFailedThe =>
      'The download failed. The part already fetched is kept, and Download will resume it.';

  @override
  String get emberUpdaterTheDownloadedFileNo =>
      'The downloaded file no longer matches the checksum the feed published for it, so it was discarded instead of installed. Download it again.';

  @override
  String get emberUpdaterAndroidCouldNotOpen =>
      'Android could not open the installer. The downloaded file is kept — try again.';

  @override
  String get emberEmergencyTryAV2rayConfig => 'Try a V2Ray config';

  @override
  String get emberSmartGroupsPageProtocolIs => 'Protocol is';

  @override
  String get emberSmartGroupsPageNameContains => 'Name contains';

  @override
  String get emberSmartGroupsPageServerContains => 'Server contains';

  @override
  String get emberSmartGroupsPageSubscriptionNameContains =>
      'Subscription name contains';

  @override
  String get emberSmartGroupsPageLatencyAtMostMs => 'Latency at most (ms)';

  @override
  String get emberAutomationVerdictPresent => 'Present';

  @override
  String get emberAutomationVerdictAbsent => 'Absent';

  @override
  String get emberAutomationVerdictDifferent => 'Different';

  @override
  String get emberDpiLabPageIntroShort =>
      'On a filtered network, the TLS handshake shape decides whether a config connects. The Lab tests your ticked strategies with quick probes; only the real check confirms one.';

  @override
  String get emberDpiLabPageIntroFull =>
      'On a filtered network, a config\'s TLS handshake shape can decide whether it connects. The Lab tests the strategies you tick with quick probes on this network — none of the ticked ones skipped, even after one works — and a strategy is confirmed only by the real check: YouTube loading through the tunnel. Any that answered can be remembered for this network. Without TLS, only Stock, TCP noise and the Zapret engine\'s byte-level modes apply.';

  @override
  String get emberDpiLabPageSeeDiagnostics => 'see Diagnostics';

  @override
  String emberDpiLabPageWithExit(String country) {
    return ' with exit $country';
  }

  @override
  String emberDpiLabPageCandidateLine(
    String label,
    String ms,
    String profile,
    String age,
  ) {
    return '$label · $ms ms · through $profile · $age';
  }

  @override
  String emberDpiLabPageUpdatedSuffix(String age) {
    return ' · updated $age';
  }

  @override
  String emberDpiLabPageExitSuffix(String country) {
    return ' · exit $country';
  }

  @override
  String emberSenpaiPageFailedRealCheckSuffix(String count) {
    return ', $count failed the real check';
  }

  @override
  String emberSenpaiPageUncheckedSuffix(String count) {
    return ', $count could not be checked';
  }

  @override
  String get emberSenpaiPageResumableSuffix => ' · resumable';

  @override
  String get emberSenpaiPageStoppedByYouSuffix => ' · stopped by you';

  @override
  String emberSenpaiPageColoSuffix(String colo) {
    return ' · $colo';
  }

  @override
  String emberSenpaiPageSpeedSuffix(String mbps) {
    return ' · $mbps Mbit/s';
  }

  @override
  String get emberSenpaiPageSpeedFailedSuffix => ' · speed failed';

  @override
  String emberSenpaiPageRowLine(String ms, String colo, String speed) {
    return '$ms ms$colo$speed';
  }

  @override
  String emberCfScannerPageProbedLine(String done, String total, String found) {
    return '$done/$total probed · $found answering';
  }

  @override
  String get emberAccountsAccountLabel => 'ACCOUNT';

  @override
  String get emberAccountsManageLabel => 'MANAGE';

  @override
  String get emberAccountsStatusLabel => 'STATUS';

  @override
  String get emberAccountsRemainingLabel => 'REMAINING';

  @override
  String emberAccountsResetsSuffix(String date) {
    return ' · resets $date';
  }

  @override
  String emberAccountsExpiresSuffix(String date) {
    return ' · expires $date';
  }

  @override
  String emberAetherPagesLocalProxySocks(String port) {
    return 'Local proxy  SOCKS 127.0.0.1:$port';
  }

  @override
  String emberAetherPagesPinnedEndpointSuffix(String peer) {
    return '; a pinned endpoint ($peer) overrides the scan';
  }

  @override
  String get emberAssistantPageNotMeasured => 'not measured';

  @override
  String get emberAssistantPageActiveSuffix => ' (active)';

  @override
  String emberBatteryReportAboutPlusPerHour(String value) {
    return ' · about +$value% per hour';
  }

  @override
  String emberBatteryReportAboutPerHour(String value) {
    return ' · about $value% per hour';
  }

  @override
  String get emberOlcrtcSettingsPageDnsHint =>
      'e.g. 8.8.8.8:53 — used by the client itself';

  @override
  String emberPairingSkippedSuffix(String count) {
    return ' ($count skipped)';
  }

  @override
  String emberPairingSectionsNotApplied(String sections) {
    return ' These sections could not be applied: $sections.';
  }

  @override
  String get emberChainBuilderPageConfigGone => '(config gone)';

  @override
  String get emberDnsttSettingsPageDelegatedHint =>
      'e.g. t.example.com (delegated to your server)';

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
  String get emberBrowserSigninPageSignInWithMozilla => 'Sign in with Mozilla';

  @override
  String get emberBrowserSigninPageTheSignInPage =>
      'The sign-in page could not be loaded. Check the connection and try again.';

  @override
  String emberBypassAppsPageNoAppsMatch(String q) {
    return 'No apps match “$q”.';
  }

  @override
  String get emberBypassAppsPageTheInstalledAppsCould =>
      'The installed apps could not be loaded.';

  @override
  String emberConnectionsViewDownUp(String formatBytes, String formatBytes2) {
    return 'Down $formatBytes · Up $formatBytes2';
  }

  @override
  String emberConnectionsViewS(String inSeconds) {
    return '${inSeconds}s';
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
    return '$bytes B';
  }

  @override
  String emberFormatDownUp(String fmtBytes, String fmtBytes2) {
    return 'Down $fmtBytes · Up $fmtBytes2';
  }

  @override
  String emberFormatS(String fmtBytes) {
    return '$fmtBytes/s';
  }

  @override
  String emberFormatS2(String value) {
    return '$value/s';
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
  String get emberLogsPageClearTheLogLines => 'Clear the log lines shown here?';

  @override
  String get emberLogsPageDejavuSansMono => 'DejaVu Sans Mono';

  @override
  String get emberLogsPageNoLinesMatchThe => 'No lines match the filter.';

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
    return '$value%';
  }

  @override
  String get emberProfileCountryHongKong => 'Hong Kong';

  @override
  String get emberProfileCountryNewZealand => 'New Zealand';

  @override
  String get emberProfileCountrySaudiArabia => 'Saudi Arabia';

  @override
  String get emberProfileCountrySouthAfrica => 'South Africa';

  @override
  String get emberProfileCountrySouthKorea => 'South Korea';

  @override
  String get emberProfileCountrySriLanka => 'Sri Lanka';

  @override
  String get emberProfileCountryUnitedKingdom => 'United Kingdom';

  @override
  String get emberProfileCountryUnitedStates => 'United States';

  @override
  String emberQuickPresetsNoConfigYetRun(String what) {
    return 'No $what config yet — run Test all first';
  }

  @override
  String get emberQuickPresetsNoPeerOfThat =>
      'No peer of that config carried traffic.';

  @override
  String get emberQuickPresetsOneTapNoList => 'One tap, no list digging.';

  @override
  String get emberQuickPresetsQuickConnect => 'Quick connect';

  @override
  String get emberQuickPresetsThatConfigCouldNot =>
      'That config could not start — trying another is safe.';

  @override
  String emberSandboxTestSheet3Probes(String latDigits) {
    return '$latDigits/3 probes';
  }

  @override
  String get emberSandboxTestSheetConnectionHold => 'Connection hold';

  @override
  String emberSandboxTestSheetMs(String latDigits) {
    return '$latDigits ms';
  }

  @override
  String emberSandboxTestSheetMs2(String ms, String ms2, String ms3) {
    return '$ms · $ms2 · $ms3 ms';
  }

  @override
  String get emberServiceCheckSheetIsolatedTestTheLive =>
      'Isolated test — the live tunnel is untouched.';

  @override
  String emberServiceCheckSheetMs(String latDigits, String latDigits2) {
    return '$latDigits ms · $latDigits2';
  }

  @override
  String get emberServiceCheckSheetNoAnswer => 'No answer';

  @override
  String get emberServiceCheckSheetNoServicesWereChecked =>
      'No services were checked.';

  @override
  String get emberServiceCheckSheetServicesThroughThisNode =>
      'Services through this node';

  @override
  String get emberSettingsPageHidePassword => 'Hide password';

  @override
  String get emberSettingsPageShowPassword => 'Show password';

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
  String get emberSettingsPageTheSettingsCouldNot =>
      'The settings could not be loaded.';

  @override
  String emberSigninDialogEmberSignInFailed(String message) {
    return 'Ember sign-in failed: $message';
  }

  @override
  String get emberSigninDialogFinishTheSignIn =>
      'Finish the sign-in on Mozilla’s page in the browser window.';

  @override
  String get emberSigninDialogMozillaSPageAsks =>
      'Mozilla’s page asks for everything, including any security code — nothing is typed here.';

  @override
  String get emberSigninDialogOpenTheSignIn => 'Open the sign-in page';

  @override
  String get emberSigninDialogOrWithYourPassword => 'or with your password';

  @override
  String get emberSigninDialogSignInWithBrowser => 'Sign in with browser';

  @override
  String get emberSigninDialogSignInWithBrowser2 =>
      'Sign in with browser instead';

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
      'Cloudflare (DNS over TLS)';

  @override
  String get emberQuickPresetsNoConfigIsSelected => 'No config is selected.';

  @override
  String get emberWidgetsPortuguSBrasil => 'Português (Brasil)';

  @override
  String get emberQuickPresetsThatConfigCannotRun =>
      'That config cannot run on this build.';

  @override
  String get emberQuickPresetsThatConfigNeedsThe =>
      'That config needs the network gateway, and this network has none.';

  @override
  String get emberWidgetsTiNgViT => 'Tiếng Việt';

  @override
  String emberOverviewPageText(String ip, String port) {
    return '$ip:$port';
  }

  @override
  String get emberProfileCountryText => 'South Africa';

  @override
  String get emberLabelRunning => 'Running';

  @override
  String get emberLabelUnverified => 'Unverified';

  @override
  String get emberLabelConfig => 'Config';

  @override
  String get emberLabelNode => 'Node';

  @override
  String get emberLabelExit => 'Exit';

  @override
  String get emberLabelSort => 'Sort';

  @override
  String get emberLabelTesting => 'Testing';

  @override
  String get emberLabelOrder => 'Order';

  @override
  String get emberLabelTriggers => 'Triggers';

  @override
  String get emberLabelAutoConnect => 'Auto-connect';

  @override
  String get emberLabelStop => 'Stop';

  @override
  String get emberLabelStopping => 'Stopping…';

  @override
  String get emberLabelBack => 'Back';

  @override
  String get emberLabelRemember => 'Remember';

  @override
  String get emberLabelWorks => 'Works';

  @override
  String get emberLabelEffective => 'Effective';

  @override
  String get emberLabelOriginal => 'Original';

  @override
  String get emberLabelExpired => 'Expired';

  @override
  String get emberLabelAssistant => 'Assistant';

  @override
  String get emberLabelEndpoint => 'Endpoint';

  @override
  String get emberLabelPrepare => 'Prepare';

  @override
  String get emberLabelAutoReconnect => 'Auto-reconnect';

  @override
  String get emberLabelUsername => 'Username';

  @override
  String get emberLabelStable => 'Stable';

  @override
  String get emberLabelBeta => 'Beta';

  @override
  String get emberLabelQuarantine => 'Quarantine';

  @override
  String get emberLabelPull => 'Pull';

  @override
  String get emberLabelKeep => 'Keep';

  @override
  String get emberLabelTested => 'Tested';

  @override
  String get emberLabelQuarantined => 'Quarantined';

  @override
  String get emberLabelStopped => 'Stopped.';

  @override
  String get emberLabelSmart => 'Smart';

  @override
  String get emberLabelPrivate => 'Private';

  @override
  String get emberLabelCall => 'Call';

  @override
  String get emberLabelProvider => 'Provider';

  @override
  String get emberLabelRoom => 'Room';

  @override
  String get emberLabelClient => 'Client';

  @override
  String get emberLabelResolver => 'Resolver';

  @override
  String get emberLabelReEnter => 'Re-enter';

  @override
  String get emberLabelReplace => 'Replace';

  @override
  String get emberLabelPrevious => 'Previous';

  @override
  String get emberLabelNext => 'Next';

  @override
  String get emberLabelKeepAlive => 'Keep-alive';

  @override
  String get emberLabelDiagnostics => 'Diagnostics';

  @override
  String get emberLabelDelay => 'Delay';

  @override
  String get emberLabelUpload => 'Upload';

  @override
  String get emberLabelFlow => 'Flow';

  @override
  String get emberLabelHost => 'Host';

  @override
  String get emberLabelFingerprint => 'Fingerprint';

  @override
  String get emberLabelUser => 'User';

  @override
  String get emberLabelObfs => 'Obfs';

  @override
  String get emberLabelAntiFilter => 'Anti-filter';

  @override
  String get emberLabelConditions => 'Conditions';

  @override
  String get emberLabelWorkers => 'Workers';

  @override
  String get emberLabelResume => 'Resume';

  @override
  String get emberLabelReachable => 'Reachable';

  @override
  String get emberLabelMilliseconds => 'Milliseconds';

  @override
  String get emberLabelLabel => 'Label';

  @override
  String get emberLabelWarning => 'Warning';

  @override
  String get emberLabelDebug => 'Debug';

  @override
  String get emberLabelEndpoints => 'Endpoints';

  @override
  String get emberLabelBoth => 'Both';

  @override
  String get emberLabelDefault => 'Default';

  @override
  String get emberLabelFirewall => 'Firewall';

  @override
  String get emberLabelAggressive => 'Aggressive';

  @override
  String get emberLabelBalanced => 'Balanced';

  @override
  String get emberLabelThorough => 'Thorough';

  @override
  String get emberLabelStealth => 'Stealth';

  @override
  String get emberLabelIronclad => 'Ironclad';

  @override
  String get emberLabelTurbo => 'Turbo';

  @override
  String get emberLabelPrivacy => 'Privacy';

  @override
  String get emberLabelIdentity => 'Identity';

  @override
  String get emberLabelObfuscation => 'Obfuscation';

  @override
  String get emberLabelPerformance => 'Performance';

  @override
  String get emberLabelRandom => 'Random';

  @override
  String get emberLabelDual => 'Dual';

  @override
  String get emberLabelReset => 'Reset';

  @override
  String get emberLabelReload => 'Reload';

  @override
  String get emberLabelRefresh => 'Refresh';

  @override
  String get emberLabelSubscription => 'Subscription';

  @override
  String get emberLabelPinned => 'Pinned';

  @override
  String get emberLabelPanel => 'Panel';

  @override
  String get emberLabelReconnect => 'Reconnect';

  @override
  String get emberLabelRotate => 'Rotate';

  @override
  String get emberLabelSaving => 'Saving…';

  @override
  String get emberLabelAuto => 'Auto';

  @override
  String get emberLabelRoute => 'Route';

  @override
  String get emberLabelNumber => 'Number';

  @override
  String get emberLabelOn => 'On';

  @override
  String get emberLabelApply => 'Apply';

  @override
  String get emberDailyReportProblemConnectFailure => 'Connect failure';

  @override
  String get emberDailyReportProblemProofUnverified => 'Adopted without proof';

  @override
  String get emberDailyReportProblemDnsFailure => 'DNS resolution failure';

  @override
  String get emberDailyReportProblemHandshakeTimeout => 'Handshake timeout';

  @override
  String get emberDailyReportProblemCoreStartFailure => 'Core start failure';

  @override
  String get emberDailyReportProblemPreviousSessionCrash =>
      'Previous session ended abruptly';

  @override
  String get emberDailyReportProblemImportRejection => 'Import rejected';

  @override
  String get emberDailyReportProblemSidecarFailure => 'Sidecar start failure';

  @override
  String get emberDailyReportProblemRegionhopLockout =>
      'RegionHop panel lockout';

  @override
  String get emberDailyReportProblemLeakWarning => 'Possible traffic leak';

  @override
  String get emberFilteringProbeUdpTraffic => 'UDP traffic';

  @override
  String get emberFilteringProbeDnsAnswers => 'DNS answers';

  @override
  String emberFilteringProbeSniName(String host) {
    return 'SNI: $host';
  }

  @override
  String emberFilteringProbeUdpOk(String ms) {
    return 'A DNS query to 8.8.8.8 over UDP was answered in $ms ms.';
  }

  @override
  String get emberFilteringProbeUdpBlocked =>
      'No answer to a UDP DNS query — UDP is filtered or dropped on this network, so UDP-based tunnels struggle here.';

  @override
  String get emberFilteringProbeDnsInconclusive =>
      'One of the two lookups failed, so the answers cannot be compared on this network.';

  @override
  String get emberFilteringProbeDnsOk =>
      'The system resolver and a clean DoH resolver agree on www.google.com.';

  @override
  String emberFilteringProbeDnsDifferent(String addresses) {
    return 'The system resolver answers www.google.com with addresses a clean resolver never returns ($addresses) — DNS is being intercepted or poisoned here.';
  }

  @override
  String emberFilteringProbeSniOk(String host, String ms) {
    return 'A TLS handshake naming $host completed in $ms ms.';
  }

  @override
  String emberFilteringProbeSniBlocked(String host) {
    return 'The TLS handshake naming $host failed — the name itself is likely filtered on this network.';
  }

  @override
  String get emberFilteringProbeIpv6Present =>
      'This device has a routable IPv6 address on this network.';

  @override
  String get emberFilteringProbeIpv6Absent =>
      'No routable IPv6 address on this network — IPv4 only, which is what the tunnels assume.';

  @override
  String get emberAutomationVerdictInconclusive => 'Inconclusive';

  @override
  String get emberWireguardUncoveredIpv6OnlyNote =>
      'IPv6-only profile — IPv4 traffic stays outside the tunnel and keeps your current IP address.';

  @override
  String get emberWireguardUncoveredIpv4OnlyNote =>
      'IPv4-only profile — IPv6 traffic stays outside the tunnel and keeps your current IP address.';

  @override
  String get emberWireguardUncoveredIpv6OnlyChip =>
      'IPv6-only — IPv4 stays outside';

  @override
  String get emberWireguardUncoveredIpv4OnlyChip =>
      'IPv4-only — IPv6 stays outside';

  @override
  String get emberRegionhopConnecting => 'Connecting';

  @override
  String get emberRegionhopFailed => 'Failed';

  @override
  String get emberRegionhopStopped => 'Stopped';

  @override
  String get emberRegionhopErrorUnreachable =>
      'Panel unreachable — check the server and the panel URL.';

  @override
  String get emberRegionhopErrorNotFound =>
      'Panel not found at this address — paste the full panel URL, including its path.';

  @override
  String get emberRegionhopErrorLoginFailed =>
      'Panel login failed — check the password.';

  @override
  String get emberRegionhopErrorLockout =>
      'Too many failed logins — the panel locks for 5 minutes. Wait, then try once.';

  @override
  String get emberRegionhopErrorBadResponse =>
      'The panel answered in an unexpected way.';

  @override
  String get emberRegionhopBlockNoBridge =>
      'Bridge not set up for this location — paste its credentials line.';

  @override
  String get emberRegionhopBlockPortMismatch =>
      'Bridge credentials don\'t match the panel\'s port for this location — paste the line from the latest setup.';

  @override
  String get emberRegionhopBlockConnecting => 'Tunnel is still connecting…';

  @override
  String get emberRegionhopBlockFailed =>
      'Tunnel failed — Start it to try again.';

  @override
  String get emberRegionhopBlockStopped =>
      'Tunnel is stopped — Start it first.';

  @override
  String emberRegionhopRelayLineShape(String line) {
    return 'Line $line: expected \"name port user password\".';
  }

  @override
  String emberRegionhopRelayLinePort(String line, String value) {
    return 'Line $line: \"$value\" is not a port.';
  }

  @override
  String emberRegionhopRelayLineDuplicate(String line, String name) {
    return 'Line $line: a second entry for \"$name\" — the first entry wins; delete the duplicate.';
  }

  @override
  String get warpCountryTitle => 'Warp country';

  @override
  String get warpCountryAuto => 'Auto (nearest)';

  @override
  String get warpCountryFastest => 'Fastest measured';

  @override
  String get warpCountryPinging => 'Pinging…';

  @override
  String get warpCountryNotMeasured => 'Not measured';

  @override
  String get warpCountryDead => 'Dead';

  @override
  String get warpCountryNoIpv6 =>
      'This network has no IPv6 route, so NAT64 Warp exits cannot be measured or used here.';

  @override
  String get warpCountryExit => 'Exit';

  @override
  String get warpCountryCustomGateway => 'Custom gateway';

  @override
  String get warpCountrySelected => 'Selected';

  @override
  String get cloudflareTitle => 'Cloudflare';

  @override
  String get cloudflareAccounts => 'Accounts';

  @override
  String get cloudflareNoAccount => 'No account added yet.';

  @override
  String get cloudflareAddAccount => 'Add account';

  @override
  String get cloudflareEmail => 'Email';

  @override
  String get cloudflareApiToken => 'API token';

  @override
  String get cloudflareAddAccountHint =>
      'Enter your Cloudflare account\'s API token or Global API Key. The token is stored sealed and is never shown.';

  @override
  String get cloudflareScheme => 'Auth scheme';

  @override
  String get cloudflareUnknown => 'Unknown';

  @override
  String get cloudflareVerified => 'Verified';

  @override
  String get cloudflareUnverified => 'Unverified';

  @override
  String get cloudflareRelayTitle => 'Warp identity relay';

  @override
  String get cloudflareRelayNotDeployed => 'Relay not deployed yet.';

  @override
  String get cloudflareVersion => 'Version';

  @override
  String get cloudflareDeployRelay => 'Deploy relay';

  @override
  String get cloudflareDeployers => 'Deployers';

  @override
  String get cloudflareNeedAccount => 'Add an account first to deploy.';

  @override
  String get cloudflareUsage => 'Usage';

  @override
  String get cloudflareNoUsage => 'No usage in the last 7 days.';

  @override
  String get cloudflareUpdateAvailable => 'Update available';

  @override
  String get cloudGroupReceivedConfigs => 'Received configs';

  @override
  String cloudGroupShowAll(int count) {
    return 'All ($count)';
  }

  @override
  String get cloudGroupShowLess => 'Show less';

  @override
  String get cloudGroupFooter =>
      'Open a group to send it to V2Ray, combine it with a clean IP, or delete it. The number on each row is how many configs it holds.';

  @override
  String get cloudGroupConfigs => 'Configs';

  @override
  String get cloudGroupSpeedBoost => 'Speed boost';

  @override
  String get cloudGroupCombine => 'Combine with a fixed IP';

  @override
  String get cloudGroupCombineSubtitle =>
      'Find a clean IP and ride these configs on it';

  @override
  String get cloudGroupCombineFooter =>
      'These configs leave through whatever address Cloudflare hands out at that moment. Combining means first finding clean IPs and then riding these same configs on them — usually several times faster. The step-by-step assistant comes with you and does the combining, testing and transferring itself.';

  @override
  String get cloudGroupConnectionPage => 'Connection page';

  @override
  String cloudGroupMoveToV2Ray(int count) {
    return 'Move $count configs to the connection page';
  }

  @override
  String get cloudGroupAllOnConnectionPage =>
      'All of them are on the connection page';

  @override
  String cloudGroupSentResult(int sent, int already) {
    return '$sent sent, $already already there';
  }

  @override
  String cloudGroupSentResultBad(int sent, int already, int bad) {
    return '$sent sent, $already already there, $bad could not be read';
  }

  @override
  String get cloudGroupCopyAll => 'Copy all';

  @override
  String get cloudGroupCopied => 'Copied';

  @override
  String cloudGroupAndMore(int count) {
    return 'and $count more configs.';
  }

  @override
  String get cloudGroupDelete => 'Delete this group';

  @override
  String get cloudGroupDeleteConfirm => 'Are you sure? Tap again to delete';

  @override
  String get cloudGroupDeleteFooter =>
      'Deleting the group only clears this list. Configs you have already moved to the connection page stay where they are.';

  @override
  String get cloudGroupManage => 'Manage';

  @override
  String get cfnetDoctorTitle => 'Cloudflare Doctor';

  @override
  String get cfnetDoctorSubtitle => 'Find where the line to Cloudflare breaks.';

  @override
  String get cfnetDiagnosisOnly =>
      'Diagnosis only — nothing here changes a connection. The strategy learning stays off.';

  @override
  String get cfnetRunDiagnosis => 'Run diagnosis';

  @override
  String get cfnetStop => 'Stop';

  @override
  String get cfnetVerdicts => 'Verdicts';

  @override
  String get cfnetEvidence => 'Evidence';

  @override
  String get cfnetNoEvidence => 'No evidence rows yet.';

  @override
  String get cfnetCopyReport => 'Copy report';

  @override
  String get cfnetCopied => 'Copied.';

  @override
  String get cfnetNetwork => 'Network';

  @override
  String get cfnetStrategiesTitle => 'CFNet strategies';

  @override
  String cfnetStrategiesCount(Object count) {
    return '$count strategies in the catalog';
  }

  @override
  String get cfnetMethodsSkipped =>
      'Methods are not measured in this build — no throwaway-core measure is wired, so they report SKIPPED.';

  @override
  String get cfnetNoLearned =>
      'Nothing learned on this network yet — run a diagnosis first.';

  @override
  String get emberXraySwitchKeepsTunnelRestartsConnections =>
      'Switching keeps the tunnel up, but current connections restart.';
}

/// The translations for Chinese, using the Han script (`zh_Hant`).
class AppLocalizationsZhHant extends AppLocalizationsZh {
  AppLocalizationsZhHant() : super('zh_Hant');

  @override
  String get appTitle => 'Ralysnd Ember';

  @override
  String get navOverview => '總覽';

  @override
  String get navAccounts => '帳號';

  @override
  String get navSettings => '設定';

  @override
  String get stateConnected => '已連線';

  @override
  String get stateConnecting => '正在連線…';

  @override
  String get stateWaiting => '等待中';

  @override
  String get waitingForAccount => '請在「帳號」頁面新增 Firefox Account 以連線。';

  @override
  String get waitingForEnabledAccount => '所有帳號都已關閉。請在「帳號」頁面啟用一個。';

  @override
  String get stateError => '錯誤';

  @override
  String get stateUnknown => '未知';

  @override
  String get restartProxy => '重新啟動代理';

  @override
  String copied(String value) {
    return '已複製 $value';
  }

  @override
  String get activeAccount => '目前帳號';

  @override
  String get noActiveAccount => '沒有使用中的帳號';

  @override
  String get quotaNotRead => '尚未取得流量資訊';

  @override
  String get unlimited => '無限制';

  @override
  String usedOf(String used, String limit) {
    return '已用 $used / $limit';
  }

  @override
  String resets(String date) {
    return '$date 重新計算';
  }

  @override
  String switchAt(int percent) {
    return '達到 $percent% 時切換帳號';
  }

  @override
  String get publicIp => '公用 IP';

  @override
  String get testConnection => '測試連線';

  @override
  String get testing => '正在測試…';

  @override
  String get testFailed => '失敗';

  @override
  String milliseconds(int value) {
    return '$value 毫秒';
  }

  @override
  String get justNow => '剛剛';

  @override
  String minutesAgo(int n) {
    return '$n 分鐘前';
  }

  @override
  String hoursAgo(int n) {
    return '$n 小時前';
  }

  @override
  String daysAgo(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count 天前',
    );
    return '$_temp0';
  }

  @override
  String atTime(String time) {
    return '於 $time';
  }

  @override
  String durationDays(int d, int h) {
    return '$d 天 $h 小時';
  }

  @override
  String durationHours(int h, int m) {
    return '$h 小時 $m 分';
  }

  @override
  String durationMinutes(int m, int s) {
    return '$m 分 $s 秒';
  }

  @override
  String durationSeconds(int s) {
    return '$s 秒';
  }

  @override
  String accountsGuide(String size) {
    return '每個 Firefox 帳號每月有 $size 流量。你可以新增多個帳號：一個用完後，應用程式會自動切換到下一個。';
  }

  @override
  String accountsOrderNote(int percent) {
    return '依此清單順序使用：每個帳戶用到 $percent%，最後一個用到流量用完。';
  }

  @override
  String get addAccount => '新增帳號';

  @override
  String lowQuotaNotice(String left, String size) {
    return '目前帳號的流量快用完了（剩餘 $left）。再新增一個帳號，可再獲得 $size。';
  }

  @override
  String get noAccounts => '尚無帳號';

  @override
  String get noAccountsHint => '新增一個 Firefox Account 以連線。';

  @override
  String get createAccountTitle => '還沒有 Firefox Account？';

  @override
  String get createAccountHint => '可在 accounts.firefox.com 免費註冊，再回來點選「新增帳號」。';

  @override
  String get moveUp => '上移';

  @override
  String get moveDown => '下移';

  @override
  String get statusActive => '使用中';

  @override
  String get statusReady => '可用';

  @override
  String get statusNeedsSignIn => '需要登入';

  @override
  String get statusReserved => '已保留';

  @override
  String get statusUnavailable => '無法使用';

  @override
  String statusUnavailableUntil(String date) {
    return '$date 前無法使用';
  }

  @override
  String get statusDisabled => '已停用';

  @override
  String get statusEnabled => '已啟用';

  @override
  String get useNow => '立即使用';

  @override
  String get signInAgain => '重新登入';

  @override
  String reasonQuotaThreshold(int percent) {
    return '此帳號已用掉 $percent% 的流量，已切換到下一個帳號。';
  }

  @override
  String get reasonQuotaExhausted => '本月流量已用完；每月重設後會再次使用。';

  @override
  String get reasonSignInRequired => '請重新登入以使用此帳號。';

  @override
  String get reasonSignInConfirm => 'Mozilla 要求確認登入：請按「重新登入」（只需驗證碼）。';

  @override
  String reasonSignInFailed(String detail) {
    return '自動登入失敗（$detail）。請重新登入。';
  }

  @override
  String reasonSignInWait(String time) {
    return '上次自動登入後不久就失效了；下次嘗試時間為 $time。';
  }

  @override
  String reasonSignInRetry(String detail, String time) {
    return '自動登入未能完成（$detail）；將在 $time 重試。';
  }

  @override
  String get reasonNotEntitled => 'Mozilla 拒絕了此帳號；稍後會重試。';

  @override
  String get more => '更多';

  @override
  String get refreshQuota => '重新整理流量';

  @override
  String get remove => '移除';

  @override
  String get removeTitle => '要移除帳號嗎？';

  @override
  String removeBody(String name) {
    return '$name 及其儲存的登入資訊將從這台電腦上移除。之後可以重新新增。';
  }

  @override
  String get unlimitedQuota => '無限流量';

  @override
  String get signInTitle => '登入';

  @override
  String get signInIntro => '使用 Firefox Account 登入。';

  @override
  String get email => '電子郵件';

  @override
  String get emailInvalid => '請輸入帳號的電子郵件';

  @override
  String get password => '密碼';

  @override
  String get passwordEmpty => '請輸入密碼';

  @override
  String get show => '顯示';

  @override
  String get hide => '隱藏';

  @override
  String get signIn => '登入';

  @override
  String get continueLabel => '繼續';

  @override
  String get done => '完成';

  @override
  String get close => '關閉';

  @override
  String get cancel => '取消';

  @override
  String get tryAgain => '再試一次';

  @override
  String get signingIn => '正在登入…';

  @override
  String get accountReady => '帳號已就緒';

  @override
  String get accountReadyHint => '已排在帳號清單的最後。';

  @override
  String get captchaLabel => '圖片中的字元';

  @override
  String get codeLabel => '驗證碼';

  @override
  String get captchaBroken => '無法顯示 CAPTCHA 圖片。';

  @override
  String stepEmailCode(String email) {
    return 'Mozilla 已將驗證碼寄到 $email，請在此輸入。';
  }

  @override
  String get stepTotp => '請輸入驗證器應用程式中的驗證碼。';

  @override
  String stepUnblockCode(String email) {
    return 'Mozilla 認為這次登入異常，已將解除封鎖碼寄到 $email，請在此輸入。';
  }

  @override
  String get stepCaptcha => '請輸入圖片中的字元。';

  @override
  String stepEmailLink(String email) {
    return '請開啟 Mozilla 寄到 $email 的確認連結，之後會自動繼續。';
  }

  @override
  String get signInFailed => '未能新增帳號。';

  @override
  String get signInCancelled => '已取消登入。';

  @override
  String get signInNoAccount => '此電子郵件沒有 Firefox Account。';

  @override
  String get signInNoAccountHint =>
      '請檢查電子郵件地址，或用它在 Mozilla 網站免費建立 Firefox Account，從信箱確認後再在此新增。';

  @override
  String get createAccountButton => '建立 Firefox Account';

  @override
  String get signInWrongPassword => '密碼錯誤。';

  @override
  String get signInNoPassword =>
      '此帳號沒有密碼：它是透過 Google 或 Apple 登入建立的。請先設定密碼，再於此用該密碼登入。';

  @override
  String get setPasswordButton => '設定密碼';

  @override
  String get signInTooManyAttempts => '嘗試次數過多。請稍候再試。';

  @override
  String get signInUnblockRejected => '解除封鎖碼未被接受。請使用 Mozilla 最新郵件中的代碼。';

  @override
  String get signInWrongCode =>
      '驗證碼錯誤或已過期。請使用 Mozilla 最新郵件中的驗證碼；寄出新驗證碼後，舊的即失效。';

  @override
  String get signInWrongTotp => '驗證碼錯誤。請輸入驗證器應用程式目前顯示的驗證碼。';

  @override
  String get signInTooManyCodes => '錯誤的驗證碼過多。請重新開始登入。';

  @override
  String get signInTimedOut => '登入耗時過長。請重新開始。';

  @override
  String get signInNetwork => '無法連線到 Mozilla。請檢查網路後再試。';

  @override
  String get coreConnecting => '正在連線到核心…';

  @override
  String get coreLost => '與核心的連線已中斷，正在重試…';

  @override
  String get cantReachCore => '無法連線到核心';

  @override
  String get startingCore => '正在啟動核心…';

  @override
  String get retry => '重試';

  @override
  String errNoCore(String path) {
    return '在應用程式旁找不到核心程式（$path）。';
  }

  @override
  String errCoreExited(String detail) {
    return '核心已停止：$detail';
  }

  @override
  String get errNotAnswering => '核心沒有回應。';

  @override
  String get errRefused => '核心拒絕連線，可能屬於另一個正在執行的副本。';

  @override
  String get settingsTitle => '設定';

  @override
  String get sectionGeneral => '一般';

  @override
  String get language => '語言';

  @override
  String get languageSystem => '系統預設';

  @override
  String get theme => '主題';

  @override
  String get themeSystem => '跟隨系統';

  @override
  String get themeLight => '淺色';

  @override
  String get themeDark => '深色';

  @override
  String get closeBehavior => '關閉視窗時';

  @override
  String get closeAsk => '每次詢問';

  @override
  String get closeTray => '最小化到系統匣';

  @override
  String get closeQuit => '結束應用程式';

  @override
  String get sectionConnection => '連線';

  @override
  String get localProxy => '本機代理';

  @override
  String get systemProxy => '系統代理';

  @override
  String get sectionRouting => '分流';

  @override
  String get routingDirect => '本地網站直接連線';

  @override
  String get routingDirectHint => '所選國家的網站和 IP 不經過 VPN，開啟更快，也更省流量。';

  @override
  String get region => '國家';

  @override
  String get regionIr => '伊朗';

  @override
  String get regionCn => '中國';

  @override
  String get regionRu => '俄羅斯';

  @override
  String get regionAf => '阿富汗';

  @override
  String get regionTr => '土耳其';

  @override
  String get regionId => '印尼';

  @override
  String get regionBr => '巴西';

  @override
  String get regionNone => '無';

  @override
  String get saved => '已儲存';

  @override
  String get dataFolder => '資料儲存位置';

  @override
  String get openFolder => '開啟資料夾';

  @override
  String get unofficialNote => '非官方用戶端，與 Mozilla 無關。';

  @override
  String get closeTitle => '要關閉視窗嗎？';

  @override
  String get closeBody => '最小化到系統匣時，VPN 會保持連線；結束則會中斷連線。';

  @override
  String get rememberChoice => '記住我的選擇';

  @override
  String get minimizeToTray => '最小化到系統匣';

  @override
  String get quit => '結束';

  @override
  String get trayOpen => '開啟';

  @override
  String get trayQuit => '結束';

  @override
  String get trayProxyOnly => '僅代理服務';

  @override
  String get traySetSystemProxy => '設定系統代理';

  @override
  String errPortInUse(String port) {
    return '連接埠 $port 已被其他程式使用，應用程式無法連線到核心。';
  }

  @override
  String proxyPortInUse(String port) {
    return '連接埠 $port 已被其他程式使用，代理無法啟動。';
  }

  @override
  String get changePort => '變更連接埠';

  @override
  String get portDialogTitle => '選擇連接埠';

  @override
  String portDialogBody(String port) {
    return '連接埠 $port 已被佔用。下方已建議一個可用的連接埠，您也可以輸入其他連接埠。';
  }

  @override
  String get portChangeBody => '應用程式會連線到此連接埠。請選擇 1024 到 65535 之間的連接埠。';

  @override
  String get portLabel => '連接埠';

  @override
  String get portInvalid => '請輸入 1024 到 65535 之間的連接埠';

  @override
  String get portBusy => '這個連接埠也在使用中';

  @override
  String get portInUse => '其他程式正在使用此連接埠';

  @override
  String get save => '儲存';

  @override
  String get proxyPort => '代理連接埠';

  @override
  String get appPort => '應用程式連接埠';

  @override
  String get welcomeTitle => '歡迎';

  @override
  String get welcomeBody => '請選擇語言和國家。您所在國家的網站會直接開啟，不經過 VPN，速度更快，也更省流量。';

  @override
  String get start => '開始';

  @override
  String routingSuggestTitle(String country) {
    return '$country網站直接連線？';
  }

  @override
  String routingSuggestBody(String country) {
    return '$country的網站和 IP 將直接開啟，不經過 VPN。您可以在「分流」中變更。';
  }

  @override
  String get yes => '是';

  @override
  String get notNow => '暫時不要';

  @override
  String get navServers => '伺服器';

  @override
  String get navLogs => '記錄';

  @override
  String get realDelay => '真實延遲';

  @override
  String noticePort(String port) {
    return 'Mozilla 的代理不會連線到連接埠 $port。只有 80、443、8080 和 8443 連接埠會經過 VPN。';
  }

  @override
  String get noticeCommand =>
      '有應用程式要求使用 UDP（遊戲、語音和視訊通話）。Mozilla 的代理只傳輸 TCP，因此無法通過。';

  @override
  String noticeTimes(int count, String time) {
    return '$count 次，最近一次 $time';
  }

  @override
  String get dismiss => '知道了';

  @override
  String get modeRecommended => '推薦';

  @override
  String get modeFastest => '最快';

  @override
  String get modeRecommendedHint => '由 Mozilla 為您選擇位置。';

  @override
  String get modeFastestHint => '每次連線時自動選擇延遲最低的位置。';

  @override
  String get testDelay => '測試真實延遲';

  @override
  String get testingDelay => '正在測試…可能需要一分鐘';

  @override
  String get search => '搜尋';

  @override
  String get noAnswer => '無回應';

  @override
  String testedAgo(String ago) {
    return '測試於 $ago';
  }

  @override
  String delaySummary(int answered, int total) {
    return '$total 個中有 $answered 個回應';
  }

  @override
  String get noServers => '尚無伺服器。核心連上 Mozilla 後就會顯示。';

  @override
  String get levelAll => '全部';

  @override
  String get filter => '篩選';

  @override
  String get follow => '自動捲動';

  @override
  String get clear => '清除';

  @override
  String get copyAll => '複製';

  @override
  String get logsCopied => '記錄已複製';

  @override
  String get noLogs => '尚無記錄。';

  @override
  String get sectionAccounts => '自動切換帳號';

  @override
  String get switchThreshold => '切換帳號門檻';

  @override
  String get switchThresholdHint => '流量用到此比例時，自動換下一個帳號。';

  @override
  String get sectionDns => 'DNS';

  @override
  String get dnsPreset => 'DNS 伺服器';

  @override
  String get dnsSystem => '系統';

  @override
  String get dnsAuto => '自動（Cloudflare、Google、Quad9）';

  @override
  String get dnsCustom => '自訂';

  @override
  String get dnsCustomHint => '每行一個：https://…/dns-query、tls://… 或 IP 位址。';

  @override
  String get dnsFallback => '失敗時改用系統 DNS';

  @override
  String get testDns => '測試 DNS';

  @override
  String get transport => '通訊協定';

  @override
  String get transportH3 => 'HTTP/3 (QUIC)';

  @override
  String get transportH2 => 'HTTP/2 (TCP)';

  @override
  String get directRules => '直接連線';

  @override
  String get directRulesHint =>
      '此清單中的網站和位址不經過 VPN，直接透過你自己的網路開啟。所選國家的規則已在此處：可以新增、修改或刪除。選擇其他國家會換成該國的規則。';

  @override
  String get restoreRegionRules => '還原該地區的規則';

  @override
  String get blockRules => '封鎖';

  @override
  String get blockRulesHint => '此清單中的網站和位址完全無法開啟，無論直連或透過 VPN：適用於廣告或你永遠不想連上的網站。';

  @override
  String get rulesTitle => '規則';

  @override
  String get ruleSyntaxTitle => '如何撰寫規則';

  @override
  String get resolveDomains => 'IP 規則也套用於網域';

  @override
  String get routingLists => 'Geo 檔案';

  @override
  String get listSource => '清單來源';

  @override
  String get listSourceCustom => '手動設定';

  @override
  String listsUpdatedAgo(String ago) {
    return '更新於 $ago';
  }

  @override
  String get updateLists => '更新 Geo 檔案';

  @override
  String get listsUpdated => 'Geo 檔案已更新。';

  @override
  String get testDestination => '測試路由';

  @override
  String get destinationHint => '網域、IP 或網址';

  @override
  String get check => '檢查';

  @override
  String get routeDirect => '直接連線';

  @override
  String get routeProxy => '經過 VPN';

  @override
  String get routeBlock => '已封鎖';

  @override
  String ruleMatched(String rule) {
    return '規則：$rule';
  }

  @override
  String get portRefusedNote => 'Mozilla 的代理不會連線到此連接埠。';

  @override
  String get sectionAdvanced => '進階';

  @override
  String get listenAddress => '允許連線的裝置';

  @override
  String get listenLocal => '127.0.0.1 · 僅本裝置';

  @override
  String get listenAll => '0.0.0.0 · 所有網路（LAN）';

  @override
  String get proxyUsername => '代理使用者名稱';

  @override
  String get proxyPassword => '代理密碼';

  @override
  String get proxyLoginHint => '應用程式需使用這組帳密連線到代理。兩者都留空則不需驗證。';

  @override
  String get loginBothOrNone => '請同時填寫兩項，或都留空。';

  @override
  String get proxyLogin => '代理驗證';

  @override
  String get idleSleep => '閒置多久後休眠';

  @override
  String get sleepNever => '從不';

  @override
  String sleepMinutes(int count) {
    return '$count 分鐘';
  }

  @override
  String get sleepHour => '1 小時';

  @override
  String get showPublicIp => '顯示公用 IP';

  @override
  String get speedInNotification => '在通知中顯示速度';

  @override
  String get liveTraffic => '即時流量';

  @override
  String get totalTraffic => '總流量';

  @override
  String get verboseLogs => '詳細記錄';

  @override
  String get webDashboard => '網頁控制台';

  @override
  String get webDashboardOpen => '開啟';

  @override
  String get webDashboardHint => '進階設定和更多工具';

  @override
  String numberInvalid(int min, int max) {
    return '請輸入 $min 到 $max 之間的數字';
  }

  @override
  String get notifySwitchedTitle => '已切換帳號';

  @override
  String notifySwitchedBody(String name) {
    return '現在使用 $name。';
  }

  @override
  String get notifySignInTitle => '需要登入';

  @override
  String get notifySignInBody => '有帳號需要在「帳號」頁面重新登入。';

  @override
  String get navAbout => '關於';

  @override
  String get appVersionLabel => '應用程式版本';

  @override
  String get coreVersionLabel => '核心版本';

  @override
  String get checkUpdates => '檢查更新';

  @override
  String get checkingUpdates => '正在檢查…';

  @override
  String get upToDate => '已是最新版本。';

  @override
  String updateAvailable(String version) {
    return '已有新版本 $version。';
  }

  @override
  String get download => '下載';

  @override
  String updateCheckFailed(String error) {
    return '無法檢查更新：$error';
  }

  @override
  String get updateNow => '更新';

  @override
  String updateDownloading(String version) {
    return '正在下載版本 $version…';
  }

  @override
  String updateReady(String version) {
    return '版本 $version 已可安裝。';
  }

  @override
  String updateInstalling(String version) {
    return '正在安裝版本 $version，應用程式將關閉並重新開啟。';
  }

  @override
  String updateFailed(String version) {
    return '無法更新至版本 $version。';
  }

  @override
  String updateDone(String version) {
    return '已更新至版本 $version。';
  }

  @override
  String updateRolledBack(String version) {
    return '更新至版本 $version 未能完成，應用程式已恢復為先前的版本。';
  }

  @override
  String get autoUpdate => '自動更新';

  @override
  String get autoUpdateHint => '新版本會在背景下載，並在下次開啟應用程式時安裝。';

  @override
  String get repoNotSet => '尚未設定 GitHub 儲存庫。';

  @override
  String get sourceCode => '原始碼';

  @override
  String get tapToConnect => '按一下以連線';

  @override
  String get tapToDisconnect => '按一下以中斷連線';

  @override
  String get startOnBoot => '開機啟動';

  @override
  String get connectOnStartup => '開機自動連線';

  @override
  String get proxyServiceActive => '代理服務執行中';

  @override
  String get navHome => '首頁';

  @override
  String get groupApp => '應用程式';

  @override
  String get stateOff => '未連線';

  @override
  String get tapToConnectPhone => '輕觸以連線';

  @override
  String get tapToDisconnectPhone => '輕觸以中斷連線';

  @override
  String lanAddress(String address) {
    return 'LAN $address';
  }

  @override
  String get recommendedLocation => '推薦位置';

  @override
  String dataLeftOf(String limit) {
    return '共 $limit';
  }

  @override
  String get homeLocation => '位置';

  @override
  String get connectedTo => '已連線到';

  @override
  String get vpnNotAllowed => 'VPN 需要您的許可。請再次輕觸按鈕並允許。';

  @override
  String get dataUsedTitle => '已用流量';

  @override
  String get bypassApps => '個別應用程式代理';

  @override
  String get connectRetrying => '無法連線。請檢查網路。';

  @override
  String get failUnreachable => 'Mozilla 伺服器在此網路上遭封鎖。請改用其他網路連線。';

  @override
  String get failRefused => 'Mozilla 伺服器拒絕了連線。請幾分鐘後再試。';

  @override
  String get failLocationRefused => '這個國家未對您的帳號開放。請選擇其他國家。';

  @override
  String get useRecommendedLocation => '使用推薦位置';

  @override
  String exitMismatch(String exit, String chosen) {
    return '您選擇了$chosen，但您的 IP 位於$exit。';
  }

  @override
  String get failSignIn => '此帳號的登入已過期。請在「帳號」頁面重新登入。';

  @override
  String get failQuota => '本月流量已用完。請新增另一個帳號。';

  @override
  String get failNotEntitled => 'Mozilla 不允許此帳號使用 VPN。請新增另一個帳號。';

  @override
  String get failRegion => 'Mozilla 不在您所在的國家提供服務。';

  @override
  String get failServer => 'Mozilla 服務暫時發生問題。應用程式會自動重試。';

  @override
  String get failNoAccount => '沒有可用的帳號。請開啟「帳號」頁面。';

  @override
  String get failTestSite => '已連線伺服器，但網站打不開。請換個國家試試。';

  @override
  String get failOther => '無法連線。請再試一次。';

  @override
  String get failNoInternet => '無網路連線。請檢查 Wi-Fi 或行動數據。';

  @override
  String get waitingForNetwork => '正在等待網路連線…';

  @override
  String proxyStartFailed(String port) {
    return '代理無法在連接埠 $port 上啟動。請選擇其他連接埠。';
  }

  @override
  String get connectionSettings => '連線設定';

  @override
  String get appModeExclude => '排除所選應用程式';

  @override
  String get appModeInclude => '僅代理所選應用程式';

  @override
  String get appModeExcludeHint => '所選應用程式直接連線，不經過 VPN：例如會拒絕境外 IP 的銀行應用程式。';

  @override
  String get appModeIncludeHint => '只有所選應用程式經過 VPN；其他應用程式直接連線。';

  @override
  String fromRegionList(String region) {
    return '推薦：列於$region清單中';
  }

  @override
  String get modeProxy => '代理';

  @override
  String get connectionMode => '連線模式';

  @override
  String get modeProxyHint => '只有已設定使用代理的應用程式會經過代理。';

  @override
  String get modeSystemProxyHint => 'Windows 和大多數應用程式都會經過代理。';

  @override
  String get modeSystemProxyHintOther => '瀏覽器和大多數應用程式都會經過代理。';

  @override
  String get suggestedApps => '推薦的應用程式';

  @override
  String get showSystemApps => '顯示系統應用程式';

  @override
  String suggestedAdded(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '已選取 $count 個推薦的應用程式',
      one: '已選取 1 個推薦的應用程式',
      zero: '推薦的應用程式都已選取',
    );
    return '$_temp0';
  }

  @override
  String get autoSection => '自動';

  @override
  String get locationsSection => '位置';

  @override
  String get dnsSummaryOk => '加密 DNS 運作正常';

  @override
  String dnsSummaryFailed(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count 個網域無法解析',
      one: '1 個網域無法解析',
    );
    return '$_temp0';
  }

  @override
  String dnsVia(String server) {
    return '透過 $server';
  }

  @override
  String dnsSummaryDiffers(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '您網路的 DNS 對 $count 個網域回傳了過濾用的位址，本應用程式不會用它解析這些網域。',
      one: '您網路的 DNS 對 1 個網域回傳了過濾用的位址，本應用程式不會用它解析這些網域。',
    );
    return '$_temp0';
  }

  @override
  String get dnsAnswer => '結果：';

  @override
  String get dnsNetworkAnswer => '網路 DNS：';

  @override
  String get dnsFiltered => '已過濾';

  @override
  String get rulesSyntaxTitle => '每行一條規則';

  @override
  String get ruleDomain => '該網站及其子網域';

  @override
  String get ruleFull => '完全符合此網域';

  @override
  String get ruleKeyword => '包含此關鍵字的網域';

  @override
  String get ruleGeosite => 'Geo 檔案中某個標籤的網站';

  @override
  String get ruleGeoip => 'Geo 檔案中某個國家的位址';

  @override
  String get ruleIp => '單一 IP 或網段';

  @override
  String get modeVpn => 'VPN';

  @override
  String get modeProxyOnly => '僅代理';

  @override
  String get noNetwork => '沒有網路連線。請開啟 Wi-Fi 或行動數據。';

  @override
  String get blockAds => '封鎖廣告';

  @override
  String systemProxyTakenBy(String address) {
    return '另一個程式將系統代理改為 $address，流量不再經過 VPN。';
  }

  @override
  String get systemProxyTakenOff => '另一個程式關閉了系統代理，流量不再經過 VPN。';

  @override
  String get setSystemProxyAgain => '重新設定';

  @override
  String get modeTun => 'TUN';

  @override
  String modeTunHint(String os) {
    return '$os 的所有流量都會經過 VPN。';
  }

  @override
  String get osWindows => 'Windows';

  @override
  String get osLinux => 'Linux';

  @override
  String get osMacos => 'macOS';

  @override
  String get tunInstallWaiting => '正在等待安裝 TUN 服務的許可…';

  @override
  String get tunInstallCancelled => 'TUN 模式需要一次系統管理員權限。未取得權限，模式未變更。';

  @override
  String tunInstallFailed(String error) {
    return '無法安裝 TUN 服務：$error';
  }

  @override
  String get tunStarting => '正在開啟 TUN 模式…';

  @override
  String get tunFailed => 'TUN 模式未能開啟，正在重試…';

  @override
  String get tunLost => 'TUN 模式意外停止，正在重試…';

  @override
  String get tunNotRunning => 'TUN 服務未在執行，正在重試…';

  @override
  String get tunMissing => 'TUN 服務未安裝。';

  @override
  String get tunOutdated => 'TUN 服務比此應用程式舊。請重新安裝以使用 TUN 模式。';

  @override
  String get tunAppOutdated => 'TUN 服務比此應用程式新。請更新應用程式以使用 TUN 模式。';

  @override
  String get tunBusy => '另一個 Firefox VPN 副本正在使用 TUN 模式。';

  @override
  String get tunInstall => '安裝';

  @override
  String get tunInstallAgain => '重新安裝';

  @override
  String get trayTunMode => 'TUN 模式（所有應用程式）';

  @override
  String get removeTunService => '移除 TUN 服務';

  @override
  String get removeTunServiceHint => '移除 TUN 模式使用的系統服務。再次選擇 TUN 時會重新安裝。';

  @override
  String get tunServiceRemoved => '已移除 TUN 服務。';

  @override
  String get tunInstallPrompt => 'Firefox VPN 想要安裝 TUN 模式的服務。';

  @override
  String get tunRemovePrompt => 'Firefox VPN 想要移除 TUN 模式的服務。';

  @override
  String tunRemoveFailed(String error) {
    return '無法移除 TUN 服務：$error';
  }

  @override
  String get sectionTun => 'TUN 設定';

  @override
  String get tunPrograms => '繞過 VPN 的程式';

  @override
  String get tunProgramsHint => '它們直接連線，不經過 Mozilla。僅適用於不用 VPN 也能正常運作的程式。';

  @override
  String get tunProgramsEmpty => '還沒有程式。';

  @override
  String get addProgram => '新增程式';

  @override
  String get programFiles => '程式';

  @override
  String get tunProgramAll => '全部流量';

  @override
  String get tunProgramAllHint => '整個程式直接連線。';

  @override
  String get tunProgramUdp => '僅 UDP';

  @override
  String get tunProgramUdpHint => '僅其 UDP 直接連線；其餘流量經過 VPN。';

  @override
  String get udpNoticeSetting => 'UDP 被封鎖時提示';

  @override
  String udpNoticeBody(String program) {
    return '$program 試圖撥打電話或線上遊戲，但在 TUN 模式下這類流量（UDP）無法經過 VPN。';
  }

  @override
  String get udpNoticeAction => '讓它的 UDP 直接連線';

  @override
  String get dontShowAgain => '不再顯示';

  @override
  String udpDirectAdded(String program) {
    return '$program：其 UDP 現在直接連線。';
  }

  @override
  String get addRunningProgram => '從正在執行的程式中選擇';

  @override
  String get addProgramFile => '選擇檔案…';

  @override
  String get addProgramName => '輸入名稱…';

  @override
  String get programNameHint =>
      '程式的檔案名稱，例如 steam.exe；* 代表任意文字（steam* 即 Steam 的所有程式）。';

  @override
  String get runningProgramsEmpty => '沒有其他正在執行的程式。';

  @override
  String get tabLog => '記錄';

  @override
  String get tabConnections => '連線';

  @override
  String get connectionsEmpty => '尚無連線。';

  @override
  String connectionsOpen(int count) {
    return '$count 個開啟';
  }

  @override
  String get connTime => '時間';

  @override
  String get connRoute => '規則';

  @override
  String get connDestination => '目標';

  @override
  String get connInbound => '入站';

  @override
  String get connProtocol => '協定';

  @override
  String get connColumns => '欄';

  @override
  String get connTraffic => '流量';

  @override
  String get connDuration => '時長';

  @override
  String get connRouteVpn => '代理';

  @override
  String get connRouteDirect => '直連';

  @override
  String get connRouteBlocked => '已封鎖';

  @override
  String get connRoutePort => '連接埠被拒';

  @override
  String get connRouteFailed => '失敗';

  @override
  String get accountsTitle => 'My accounts';

  @override
  String get activeBadge => 'Active';

  @override
  String get addByPaste => 'Add from clipboard';

  @override
  String get addByQr => 'Scan QR code';

  @override
  String get addFirefoxAccount => 'Add Firefox account';

  @override
  String get addManual => 'Add manually';

  @override
  String get addSubscription => 'Add subscription';

  @override
  String get addressRequired => 'Enter the server address.';

  @override
  String get allServers => 'All servers';

  @override
  String get allSettings => 'All settings';

  @override
  String get allowInsecure => 'Allow insecure (skip certificate check)';

  @override
  String get autoRotation => 'Auto-rotation';

  @override
  String get backupData => 'Back up V2Ray data';

  @override
  String get blockDomains => 'Blocked domains (direct block list)';

  @override
  String get chooseServer => 'Choose a server';

  @override
  String get chooseServerSub => 'Or let the smart pick find the fastest';

  @override
  String get closeAction => 'Close';

  @override
  String get connectionSection => 'Connection';

  @override
  String get copyLink => 'Copy link';

  @override
  String get coreLogs => 'Core logs';

  @override
  String get customRules => 'Custom routing rules';

  @override
  String daysLeft(String days) {
    return '$days days left';
  }

  @override
  String get delayTest => 'Real delay test';

  @override
  String get deleteProfile => 'Delete config';

  @override
  String get deleteSubscription => 'Delete subscription';

  @override
  String get directDomains => 'Direct domains';

  @override
  String get directIps => 'Direct IPs / CIDR';

  @override
  String get dnsSection => 'DNS';

  @override
  String get doh => 'Encrypted DNS (DoH)';

  @override
  String get dohSub => 'Name lookups go over HTTPS through the tunnel';

  @override
  String get domainStrategy => 'Domain strategy';

  @override
  String get duplicate => 'Duplicate';

  @override
  String get editProfile => 'Edit config';

  @override
  String get enableUdp => 'UDP relay';

  @override
  String get fakeDns => 'FakeDNS';

  @override
  String get fieldAddress => 'Address';

  @override
  String get fieldCongestion => 'Congestion control';

  @override
  String get fieldDownMbps => 'Downlink (Mbps)';

  @override
  String get fieldHeaderType => 'Header type';

  @override
  String get fieldKeepAlive => 'Persistent keep-alive';

  @override
  String get fieldLocalAddress => 'Local address (e.g. 172.16.0.2/32)';

  @override
  String get fieldMethod => 'Encryption method';

  @override
  String get fieldMode => 'Mode';

  @override
  String get fieldName => 'Name';

  @override
  String get fieldNetwork => 'Transport';

  @override
  String get fieldObfsPassword => 'Obfs password';

  @override
  String get fieldPassword => 'Password';

  @override
  String get fieldPath => 'Path';

  @override
  String get fieldPeerPublicKey => 'Peer public key';

  @override
  String get fieldPlugin => 'Plugin';

  @override
  String get fieldPort => 'Port';

  @override
  String get fieldPreSharedKey => 'Pre-shared key (optional)';

  @override
  String get fieldProtocol => 'Protocol';

  @override
  String get fieldPublicKey => 'Public key (pbk)';

  @override
  String get fieldReserved => 'Reserved (e.g. 0,0,0)';

  @override
  String get fieldSecretKey => 'Private key';

  @override
  String get fieldSecurity => 'Security';

  @override
  String get fieldSeed => 'Seed';

  @override
  String get fieldShortId => 'Short ID (sid)';

  @override
  String get fieldUdpRelayMode => 'UDP relay mode';

  @override
  String get fieldUpMbps => 'Uplink (Mbps)';

  @override
  String get filterAll => 'All';

  @override
  String get fragment => 'TLS fragmenting';

  @override
  String get fragmentSub => 'Splits the first TLS packet to slip past filters';

  @override
  String get generalSection => 'General';

  @override
  String get httpPort => 'Local HTTP port';

  @override
  String get importAction => 'Import';

  @override
  String importedCount(int count) {
    return '$count configs added';
  }

  @override
  String get ipv6Route => 'IPv6 route';

  @override
  String get languageRow => 'Language';

  @override
  String get licenseNote =>
      'Open source under GPLv3; based on the Firefox VPN client by armanlife. The Xray engine is Xray-core (MPL-2.0) with a tun2socks bridge.';

  @override
  String get linkCopied => 'Link copied';

  @override
  String get localDns => 'Local DNS (for the VPN interface)';

  @override
  String get looseGroup => 'My configs';

  @override
  String get modeMozilla => 'Mozilla';

  @override
  String get modeV2ray => 'V2Ray';

  @override
  String get msUnit => 'ms';

  @override
  String get mux => 'Mux';

  @override
  String get muxSub => 'Multiplexes connections over one tunnel';

  @override
  String get navSubscriptions => 'Subscriptions';

  @override
  String get noAccountYet => 'No account yet — add one to connect';

  @override
  String get noAccountsYet => 'No accounts yet';

  @override
  String get noProfileSelected => 'Choose a config first';

  @override
  String get noProfilesYet =>
      'No configs yet. Paste links, scan a QR code or add a subscription.';

  @override
  String get noServersFound => 'No servers found';

  @override
  String get noSubscriptionsYet => 'No subscriptions yet';

  @override
  String get noUsageInfo => 'No usage reported by this subscription';

  @override
  String get nothingImported => 'Nothing could be imported';

  @override
  String get optimalChip => 'Optimal';

  @override
  String get pasteHint =>
      'One or more share links (vless, vmess, trojan, ss, wireguard, hysteria2, tuic), a subscription link (https://…), or a whole subscription body.';

  @override
  String get perAppProxy => 'Per-app routing';

  @override
  String get pingLabel => 'Ping';

  @override
  String get presetBypassIran => 'Bypass Iran';

  @override
  String get presetBypassLan => 'Bypass LAN';

  @override
  String get presetDirectAll => 'All direct';

  @override
  String get presetGlobal => 'Global';

  @override
  String profilesCount(String count) {
    return '$count configs';
  }

  @override
  String get proxyDomains => 'Proxied domains';

  @override
  String get recommendedServer => 'Recommended server';

  @override
  String get recommendedServerSub => 'Recommended • lowest ping';

  @override
  String remainingGb(String gb) {
    return '$gb GB remaining';
  }

  @override
  String remainingOf(String remaining, String total) {
    return '$remaining GB remaining of $total GB';
  }

  @override
  String get remoteDns => 'Remote DNS';

  @override
  String get removeAccount => 'Remove account';

  @override
  String get restoreData => 'Restore V2Ray data';

  @override
  String get restoreFailed => 'That backup could not be restored';

  @override
  String get restoreOk => 'Data restored';

  @override
  String get routingPreset => 'Routing preset';

  @override
  String get saveAction => 'Save';

  @override
  String get savedNote => 'Saved — applies to the next connection';

  @override
  String get searchConfig => 'Search configs...';

  @override
  String get searchCountry => 'Search country...';

  @override
  String get sectionBasic => 'Server';

  @override
  String get sectionSecurity => 'Security';

  @override
  String get sectionTransport => 'Transport';

  @override
  String get secureConnection => 'Secure connection established';

  @override
  String get shareQr => 'Show QR code';

  @override
  String get shareQrHint =>
      'Scan this code in another app to import the config';

  @override
  String get signInNeeded => 'Sign-in needed';

  @override
  String get smartPick => 'Smart pick • fastest server';

  @override
  String get smartPickSub => 'The core measures and picks the best exit';

  @override
  String get smartRouting => 'Smart routing';

  @override
  String get smartRoutingSub =>
      'Regional sites go direct; when on, it saves quota';

  @override
  String get sniffing => 'Sniffing';

  @override
  String get socksPort => 'Local SOCKS port';

  @override
  String get sortByDelay => 'Sort by delay';

  @override
  String get sortByName => 'Sort by name';

  @override
  String get speedTest => 'Speed test';

  @override
  String get startFailed => 'The tunnel did not start — check the core logs';

  @override
  String get statusConnected => 'Connected';

  @override
  String get statusDisconnected => 'Disconnected';

  @override
  String get subAdded => 'Subscription added';

  @override
  String get subAutoUpdate => 'Auto-update';

  @override
  String get subNameHint => 'Name (optional)';

  @override
  String subUsedOf(String used, String total) {
    return '$used of $total GB used';
  }

  @override
  String get subscriptionsTitle => 'Subscriptions';

  @override
  String get tagline => 'Secure • Fast • Private';

  @override
  String get tuicNote =>
      'TUIC is saved and can be shared, but the Xray core has no TUIC outbound, so it cannot connect yet.';

  @override
  String get unsupportedProtocol => 'Core does not support this protocol';

  @override
  String get updateAll => 'Update all';

  @override
  String get updateOnLaunch => 'Update on launch when stale';

  @override
  String usedPercent(String percent) {
    return '$percent٪ used';
  }

  @override
  String get versionRow => 'Version';

  @override
  String get working => 'Working…';

  @override
  String get subUpdateFailed => 'Update failed';

  @override
  String get infoRow => 'Info';

  @override
  String get connectAction => 'Connect';

  @override
  String get disconnectAction => 'Disconnect';

  @override
  String get resetStats => 'Reset statistics';

  @override
  String get mapHome => 'Home';

  @override
  String get modePsiphon => 'Psiphon';

  @override
  String get psiphonRegionAuto => 'Automatic';

  @override
  String get psiphonExitRegion => 'Exit region';

  @override
  String get psiphonLocalProxies => 'Local proxies';

  @override
  String get psiphonVpnMode => 'VPN';

  @override
  String get psiphonProxyOnly => 'Proxy only';

  @override
  String get psiphonConnectionMode => 'Connection mode';

  @override
  String get psiphonNextConnectHint =>
      'Changes apply the next time you connect.';

  @override
  String get psiphonUpstreamProxy => 'Upstream proxy';

  @override
  String get psiphonUpstreamHint =>
      'Psiphon connects through this proxy first (optional). A URL like http://user:pass@host:port or socks5://host:port.';

  @override
  String get psiphonTransports => 'Transports';

  @override
  String get psiphonTransportsAuto => 'Automatic';

  @override
  String get psiphonNoAccount =>
      'No account needed — Psiphon is free and anonymous.';

  @override
  String get psiphonLogs => 'Psiphon logs';

  @override
  String get modeLantern => 'Lantern';

  @override
  String get lanternAutoFree => 'Automatic (Free)';

  @override
  String get lanternFreeHint =>
      'The free plan picks the server automatically — there is no server choice on the free plan.';

  @override
  String get lanternNoAccount =>
      'No account needed — Lantern\'s free plan works without sign-up.';

  @override
  String get lanternLogs => 'Lantern logs';

  @override
  String get lanternServer => 'Server';

  @override
  String get lanternDataCap => 'Free data';

  @override
  String get lanternLocalProxy => 'Local proxy';

  @override
  String get modeWarp => 'WARP+';
}
