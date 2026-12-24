const int kMaxProviderAccountSlots = 32;

class ProviderAccountSlotModel {
  const ProviderAccountSlotModel({
    required this.id,
    this.label,
    this.accountLabel,
    this.email,
    this.planType,
    this.tierName,
    this.version,
    this.isDefault,
    this.isActive,
    this.loggedIn,
    this.hasCredentials,
    this.createdAt,
    this.updatedAt,
    this.lastUsedAt,
  });

  final String id;
  final String? label;
  final String? accountLabel;
  final String? email;
  final String? planType;
  final String? tierName;
  final String? version;
  final bool? isDefault;
  final bool? isActive;
  final bool? loggedIn;
  final bool? hasCredentials;
  final String? createdAt;
  final String? updatedAt;
  final String? lastUsedAt;

  String get displayLabel => _firstText([accountLabel, label, email, id]);

  factory ProviderAccountSlotModel.fromJson(Map<String, dynamic> json) {
    return ProviderAccountSlotModel(
      id: json['id']?.toString().trim() ?? '',
      label: _optionalText(json['label']),
      accountLabel: _optionalText(json['accountLabel']),
      email: _optionalText(json['email']),
      planType: _optionalText(json['planType']),
      tierName: _optionalText(json['tierName']),
      version: _optionalText(json['version']),
      isDefault: _optionalBool(json['isDefault']),
      isActive: _optionalBool(json['isActive']),
      loggedIn: _optionalBool(json['loggedIn']),
      hasCredentials: _optionalBool(json['hasCredentials']),
      createdAt: _optionalText(json['createdAt']),
      updatedAt: _optionalText(json['updatedAt']),
      lastUsedAt: _optionalText(json['lastUsedAt']),
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    if (label != null) 'label': label,
    if (accountLabel != null) 'accountLabel': accountLabel,
    if (email != null) 'email': email,
    if (planType != null) 'planType': planType,
    if (tierName != null) 'tierName': tierName,
    if (version != null) 'version': version,
    if (isDefault != null) 'isDefault': isDefault,
    if (isActive != null) 'isActive': isActive,
    if (loggedIn != null) 'loggedIn': loggedIn,
    if (hasCredentials != null) 'hasCredentials': hasCredentials,
    if (createdAt != null) 'createdAt': createdAt,
    if (updatedAt != null) 'updatedAt': updatedAt,
    if (lastUsedAt != null) 'lastUsedAt': lastUsedAt,
  };
}

class ProviderPendingLoginModel {
  const ProviderPendingLoginModel({
    required this.loginId,
    required this.verificationUrl,
    this.userCode,
    this.accountId,
    this.mode,
  });

  final String loginId;
  final String verificationUrl;
  final String? userCode;
  final String? accountId;
  final String? mode;

  factory ProviderPendingLoginModel.fromJson(Map<String, dynamic> json) {
    return ProviderPendingLoginModel(
      loginId: json['loginId']?.toString().trim() ?? '',
      verificationUrl: json['verificationUrl']?.toString().trim() ?? '',
      userCode: _optionalText(json['userCode']),
      accountId: _optionalText(json['accountId']),
      mode: _optionalText(json['mode']),
    );
  }
}

class ProviderAccountStateModel {
  const ProviderAccountStateModel({
    required this.providerId,
    required this.kind,
    this.installed,
    this.loggedIn,
    this.accountType,
    this.email,
    this.planType,
    this.accountLabel,
    this.tierName,
    this.version,
    this.activeAccountId,
    this.checkedAt,
    this.stale = false,
    this.refreshing = false,
    this.accounts = const [],
    this.pendingLogin,
  });

  final String providerId;
  final String kind;
  final bool? installed;
  final bool? loggedIn;
  final String? accountType;
  final String? email;
  final String? planType;
  final String? accountLabel;
  final String? tierName;
  final String? version;
  final String? activeAccountId;
  final String? checkedAt;
  final bool stale;
  final bool refreshing;
  final List<ProviderAccountSlotModel> accounts;
  final ProviderPendingLoginModel? pendingLogin;

  ProviderAccountSlotModel? get activeAccount {
    final activeId = activeAccountId;
    if (activeId != null) {
      for (final account in accounts) {
        if (account.id == activeId) return account;
      }
    }
    for (final account in accounts) {
      if (account.isActive == true) return account;
    }
    return null;
  }

  factory ProviderAccountStateModel.fromJson(
    Map<String, dynamic> json, {
    required String providerId,
    required String kind,
  }) {
    final source = _unwrap(json);
    final rawAccounts = source['accounts'];
    final accounts = rawAccounts is List
        ? rawAccounts
              .whereType<Map>()
              .map(
                (item) => ProviderAccountSlotModel.fromJson(
                  item.cast<String, dynamic>(),
                ),
              )
              .where((item) => item.id.isNotEmpty)
              .take(kMaxProviderAccountSlots)
              .toList(growable: false)
        : const <ProviderAccountSlotModel>[];
    final rawPending = source['pendingLogin'];
    return ProviderAccountStateModel(
      providerId: providerId,
      kind: kind,
      installed: _optionalBool(source['installed']),
      loggedIn: _optionalBool(source['loggedIn']),
      accountType: _optionalText(source['accountType']),
      email: _optionalText(source['email']),
      planType: _optionalText(source['planType']),
      accountLabel: _optionalText(source['accountLabel']),
      tierName: _optionalText(source['tierName']),
      version: _optionalText(source['version']),
      activeAccountId: _optionalText(source['activeAccountId']),
      checkedAt: _optionalText(source['checkedAt'] ?? source['fetchedAt']),
      stale: source['stale'] == true,
      refreshing: source['refreshing'] == true,
      accounts: List.unmodifiable(accounts),
      pendingLogin: rawPending is Map
          ? ProviderPendingLoginModel.fromJson(
              rawPending.cast<String, dynamic>(),
            )
          : null,
    );
  }

  Map<String, dynamic> toJson() => {
    'providerId': providerId,
    'kind': kind,
    if (installed != null) 'installed': installed,
    if (loggedIn != null) 'loggedIn': loggedIn,
    if (accountType != null) 'accountType': accountType,
    if (email != null) 'email': email,
    if (planType != null) 'planType': planType,
    if (accountLabel != null) 'accountLabel': accountLabel,
    if (tierName != null) 'tierName': tierName,
    if (version != null) 'version': version,
    if (activeAccountId != null) 'activeAccountId': activeAccountId,
    if (checkedAt != null) 'checkedAt': checkedAt,
    'stale': stale,
    'refreshing': refreshing,
    'accounts': accounts.map((item) => item.toJson()).toList(growable: false),
    if (pendingLogin != null)
      'pendingLogin': {
        'loginId': pendingLogin!.loginId,
        'verificationUrl': pendingLogin!.verificationUrl,
        if (pendingLogin!.userCode != null) 'userCode': pendingLogin!.userCode,
        if (pendingLogin!.accountId != null)
          'accountId': pendingLogin!.accountId,
        if (pendingLogin!.mode != null) 'mode': pendingLogin!.mode,
      },
  };
}

Map<String, dynamic> _unwrap(Map<String, dynamic> json) {
  final account = json['account'];
  if (account is Map) return account.cast<String, dynamic>();
  return json;
}

String? _optionalText(Object? value) {
  final text = value?.toString().trim() ?? '';
  return text.isEmpty ? null : text;
}

String _firstText(Iterable<String?> values) {
  for (final value in values) {
    if (value != null && value.isNotEmpty) return value;
  }
  return '';
}

bool? _optionalBool(Object? value) => value is bool ? value : null;
