import '../l10n/app_text.dart';
import 'account_cooldown.dart';
import 'provider_quota_summary.dart';

/// Antigravity 单个 Google 账号槽位模型（对齐 Console `AntigravityAccountItem`）。
class AntigravityAccountItem {
  const AntigravityAccountItem({
    required this.id,
    this.label,
    this.accountLabel,
    this.tierName,
    this.version,
    this.isDefault = false,
    this.loggedIn,
    this.hasCredentials = false,
    this.quota,
    this.quotaCheckedAt,
    this.cooldown,
    this.cooldowns = const [],
    this.lastUsedAt,
  });

  final String id;
  final String? label;
  final String? accountLabel;
  final String? tierName;
  final String? version;
  final bool isDefault;
  final bool? loggedIn;
  final bool hasCredentials;
  final ProviderQuotaAntigravitySnapshot? quota;
  final String? quotaCheckedAt;
  final AccountCooldownView? cooldown;
  final List<AccountCooldownView> cooldowns;
  final String? lastUsedAt;

  List<AccountCooldownView> activeCooldowns([DateTime? now]) =>
      AccountCooldownView.mergeActiveList(
        rawList: null,
        rawSingle: null,
        now: now,
      );

  List<AccountCooldownView> resolveActiveCooldowns([DateTime? now]) {
    final byScope = <String, AccountCooldownView>{};
    for (final item in cooldowns) {
      if (!item.isActiveAt(now)) continue;
      byScope.putIfAbsent(item.scopeKey, () => item);
    }
    if (cooldown != null && cooldown!.isActiveAt(now)) {
      byScope.putIfAbsent(cooldown!.scopeKey, () => cooldown!);
    }
    return List.unmodifiable(byScope.values);
  }

  /// 对外展示名称：优先使用显式备注，其次回退默认账号文案或槽位 ID。
  String get effectiveLabel {
    final l = label?.trim() ?? '';
    if (l.isNotEmpty) return l;
    final al = accountLabel?.trim() ?? '';
    if (al.isNotEmpty) return al;
    return isDefault ? AppText.current('默认账号') : id;
  }

  /// 原始已保存备注（供行内编辑初始化，不含默认兜底文案）。
  String get rawNote =>
      (label?.trim().isNotEmpty == true
          ? label
          : accountLabel?.trim().isNotEmpty == true
          ? accountLabel
          : '') ??
      '';

  /// 判定槽位是否已登录：缺省 `loggedIn` 时对激活槽位看全局态、其余槽位回退 `hasCredentials` 防误报。
  bool resolveLoggedIn({
    required bool globalLoggedIn,
    required String? activeAccountId,
  }) {
    if (loggedIn != null) return loggedIn!;
    final isActive =
        activeAccountId != null &&
        activeAccountId.isNotEmpty &&
        id == activeAccountId;
    return isActive ? globalLoggedIn : hasCredentials;
  }

  AntigravityAccountItem copyWith({String? label, String? accountLabel}) {
    return AntigravityAccountItem(
      id: id,
      label: label ?? this.label,
      accountLabel: accountLabel ?? this.accountLabel,
      tierName: tierName,
      version: version,
      isDefault: isDefault,
      loggedIn: loggedIn,
      hasCredentials: hasCredentials,
      quota: quota,
      quotaCheckedAt: quotaCheckedAt,
      cooldown: cooldown,
      cooldowns: cooldowns,
      lastUsedAt: lastUsedAt,
    );
  }

  factory AntigravityAccountItem.fromJson(Map<String, dynamic> json) {
    String? optStr(String key) {
      final raw = json[key]?.toString().trim() ?? '';
      return raw.isEmpty ? null : raw;
    }

    final rawQuota = json['quota'];
    final quotaMap = rawQuota is Map ? rawQuota.cast<String, dynamic>() : null;
    final checkedAt =
        optStr('quotaCheckedAt') ??
        (quotaMap?['fetchedAt']?.toString().trim().isNotEmpty == true
            ? quotaMap!['fetchedAt'].toString().trim()
            : null);
    final rawCooldowns = json['cooldowns'];
    final parsedCooldowns = rawCooldowns is List
        ? rawCooldowns
              .map(MobileCooldown.tryParse)
              .whereType<AccountCooldownView>()
              .toList(growable: false)
        : const <AccountCooldownView>[];
    return AntigravityAccountItem(
      id: (json['id']?.toString().trim() ?? ''),
      label: optStr('label'),
      accountLabel: optStr('accountLabel'),
      tierName: optStr('tierName'),
      version: optStr('version'),
      isDefault: json['isDefault'] == true,
      loggedIn: json['loggedIn'] is bool ? json['loggedIn'] as bool : null,
      hasCredentials: json['hasCredentials'] == true,
      quota: quotaMap != null
          ? ProviderQuotaAntigravitySnapshot.fromJson(quotaMap)
          : null,
      quotaCheckedAt: checkedAt,
      cooldown: MobileCooldown.tryParse(json['cooldown']),
      cooldowns: parsedCooldowns,
      lastUsedAt: optStr('lastUsedAt'),
    );
  }
}

/// 校验并封装中的 Google OAuth 待提交会话。
class AntigravityPendingLogin {
  const AntigravityPendingLogin({
    required this.loginId,
    required this.verificationUrl,
    this.accountId,
    this.mode = 'active',
    this.expiresAt,
  });

  final String loginId;
  final String verificationUrl;
  final String? accountId;
  final String mode;
  final String? expiresAt;

  bool get isNewMode => mode == 'new';

  static AntigravityPendingLogin? tryParse(Object? raw) {
    if (raw is! Map) return null;
    final map = raw.cast<String, dynamic>();
    final loginId = map['loginId']?.toString().trim() ?? '';
    final verificationUrl = map['verificationUrl']?.toString().trim() ?? '';
    final uri = Uri.tryParse(verificationUrl);
    // 严格限制 Google OAuth 域名，防止非预期外跳。
    if (loginId.isEmpty ||
        uri == null ||
        uri.scheme != 'https' ||
        uri.host != 'accounts.google.com') {
      return null;
    }
    final modeRaw = map['mode']?.toString().trim();
    return AntigravityPendingLogin(
      loginId: loginId,
      verificationUrl: uri.toString(),
      accountId: map['accountId']?.toString().trim().isNotEmpty == true
          ? map['accountId'].toString().trim()
          : null,
      mode: modeRaw == 'new' ? 'new' : 'active',
      expiresAt: map['expiresAt']?.toString().trim().isNotEmpty == true
          ? map['expiresAt'].toString().trim()
          : null,
    );
  }
}

/// Antigravity Provider 多账号汇总状态（对齐 Console `AntigravityAccountState`）。
class AntigravityAccountState {
  const AntigravityAccountState({
    this.installed = true,
    this.loggedIn = false,
    this.tierName,
    this.version,
    this.accountLabel,
    this.activeAccountId,
    this.autoFailoverEnabled,
    this.accounts = const [],
    this.pendingLogin,
  });

  final bool installed;
  final bool loggedIn;
  final String? tierName;
  final String? version;
  final String? accountLabel;
  final String? activeAccountId;
  final bool? autoFailoverEnabled;
  final List<AntigravityAccountItem> accounts;
  final AntigravityPendingLogin? pendingLogin;

  int get loggedInCount => accounts
      .where(
        (acc) => acc.resolveLoggedIn(
          globalLoggedIn: loggedIn,
          activeAccountId: activeAccountId,
        ),
      )
      .length;

  AntigravityAccountItem? get activeAccount {
    if (accounts.isEmpty) return null;
    if (activeAccountId != null && activeAccountId!.isNotEmpty) {
      for (final acc in accounts) {
        if (acc.id == activeAccountId) return acc;
      }
    }
    return accounts.first;
  }

  AntigravityAccountState copyWith({
    List<AntigravityAccountItem>? accounts,
    String? accountLabel,
  }) {
    return AntigravityAccountState(
      installed: installed,
      loggedIn: loggedIn,
      tierName: tierName,
      version: version,
      accountLabel: accountLabel ?? this.accountLabel,
      activeAccountId: activeAccountId,
      autoFailoverEnabled: autoFailoverEnabled,
      accounts: accounts ?? this.accounts,
      pendingLogin: pendingLogin,
    );
  }

  factory AntigravityAccountState.fromJson(Map<String, dynamic> json) {
    String? optStr(String key) {
      final raw = json[key]?.toString().trim() ?? '';
      return raw.isEmpty ? null : raw;
    }

    final rawAccounts = json['accounts'];
    final accounts = rawAccounts is List
        ? rawAccounts
              .whereType<Map>()
              .map(
                (item) => AntigravityAccountItem.fromJson(
                  item.cast<String, dynamic>(),
                ),
              )
              .where((item) => item.id.isNotEmpty)
              .toList(growable: false)
        : const <AntigravityAccountItem>[];

    return AntigravityAccountState(
      installed: json['installed'] != false,
      loggedIn: json['loggedIn'] == true,
      tierName: optStr('tierName'),
      version: optStr('version'),
      accountLabel: optStr('accountLabel'),
      activeAccountId: optStr('activeAccountId'),
      autoFailoverEnabled: json['autoFailoverEnabled'] is bool
          ? json['autoFailoverEnabled'] as bool
          : null,
      accounts: accounts,
      pendingLogin: AntigravityPendingLogin.tryParse(json['pendingLogin']),
    );
  }
}
