import 'account_cooldown.dart';
import 'provider_usage.dart';

class ProviderQuotaRateLimitWindow {
  const ProviderQuotaRateLimitWindow({
    required this.id,
    required this.period,
    required this.usedPercent,
    this.name,
    this.windowDurationMins,
    this.resetsAt,
  });

  final String id;
  final String? name;
  final String period;
  final double usedPercent;
  final int? windowDurationMins;
  final DateTime? resetsAt;

  factory ProviderQuotaRateLimitWindow.fromJson(Map<String, dynamic> json) {
    return ProviderQuotaRateLimitWindow(
      id: json['id']?.toString() ?? '',
      name: _optionalString(json['name']),
      period: json['period']?.toString() ?? 'primary',
      usedPercent: _clampPercent(json['usedPercent']),
      windowDurationMins: _positiveInt(json['windowDurationMins']),
      resetsAt: _parseResetDateTime(json['resetsAt']),
    );
  }
}

class ProviderQuotaBalanceSnapshot {
  const ProviderQuotaBalanceSnapshot({
    this.unit,
    this.unitSymbol,
    this.unlimited = false,
    this.limit,
    this.used,
    this.remaining,
  });

  final ProviderUsageUnit? unit;
  final String? unitSymbol;
  final bool unlimited;
  final double? limit;
  final double? used;
  final double? remaining;

  factory ProviderQuotaBalanceSnapshot.fromJson(Map<String, dynamic> json) {
    final unlimited = json['unlimited'] == true;
    return ProviderQuotaBalanceSnapshot(
      unit: _parseUsageUnit(json['unit']),
      unitSymbol: _optionalString(json['unitSymbol']),
      unlimited: unlimited,
      limit: unlimited ? null : _finiteDouble(json['limit']),
      used: _finiteDouble(json['used']),
      remaining: unlimited ? null : _finiteDouble(json['remaining']),
    );
  }
}

class ProviderQuotaAntigravityBucket {
  const ProviderQuotaAntigravityBucket({
    required this.id,
    required this.name,
    required this.window,
    required this.remainingPercent,
    required this.usedPercent,
    this.resetTime,
    this.description,
  });

  final String id;
  final String name;
  final String window;
  final double remainingPercent;
  final double usedPercent;
  final DateTime? resetTime;
  final String? description;

  factory ProviderQuotaAntigravityBucket.fromJson(Map<String, dynamic> json) {
    final remaining = _clampPercent(json['remainingPercent']);
    final hasUsed = json['usedPercent'] is num;
    final used = hasUsed
        ? _clampPercent(json['usedPercent'])
        : (100 - remaining).clamp(0, 100).toDouble();
    return ProviderQuotaAntigravityBucket(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      window: json['window']?.toString() ?? '',
      remainingPercent: remaining,
      usedPercent: used,
      resetTime: _parseResetDateTime(json['resetTime']),
      description: _optionalString(json['description']),
    );
  }
}

class ProviderQuotaAntigravityGroup {
  const ProviderQuotaAntigravityGroup({
    required this.name,
    this.description,
    this.buckets = const [],
  });

  final String name;
  final String? description;
  final List<ProviderQuotaAntigravityBucket> buckets;

  factory ProviderQuotaAntigravityGroup.fromJson(Map<String, dynamic> json) {
    final rawBuckets = json['buckets'] as List? ?? const [];
    return ProviderQuotaAntigravityGroup(
      name: json['name']?.toString() ?? '',
      description: _optionalString(json['description']),
      buckets: rawBuckets
          .whereType<Map>()
          .map(
            (item) => ProviderQuotaAntigravityBucket.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
    );
  }
}

class ProviderQuotaAntigravitySnapshot {
  const ProviderQuotaAntigravitySnapshot({
    required this.installed,
    this.version,
    this.tierName,
    this.accountId,
    this.accountLabel,
    this.isActive,
    this.loggedIn,
    this.checkedAt,
    this.stale = false,
    this.refreshing = false,
    this.groups = const [],
    this.note,
  });

  final bool installed;
  final String? version;
  final String? tierName;
  final String? accountId;
  final String? accountLabel;
  final bool? isActive;
  final bool? loggedIn;
  final String? checkedAt;
  final bool stale;
  final bool refreshing;
  final List<ProviderQuotaAntigravityGroup> groups;
  final String? note;

  factory ProviderQuotaAntigravitySnapshot.fromJson(Map<String, dynamic> json) {
    final rawGroups = json['groups'] as List? ?? const [];
    return ProviderQuotaAntigravitySnapshot(
      installed: json['installed'] == true,
      version: _optionalString(json['version']),
      tierName: _optionalString(json['tierName']),
      accountId: _optionalString(json['accountId']),
      accountLabel: _optionalString(json['accountLabel']),
      isActive: json['isActive'] is bool ? json['isActive'] as bool : null,
      loggedIn: json['loggedIn'] is bool ? json['loggedIn'] as bool : null,
      checkedAt: _optionalString(json['checkedAt']),
      stale: json['stale'] == true,
      refreshing: json['refreshing'] == true,
      groups: rawGroups
          .whereType<Map>()
          .map(
            (item) => ProviderQuotaAntigravityGroup.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      note: _optionalString(json['note']),
    );
  }
}

class ProviderQuotaSummaryItem {
  const ProviderQuotaSummaryItem({
    this.retryAfterMs,
    required this.providerId,
    required this.providerName,
    required this.providerType,
    required this.kind,
    this.accountId,
    this.accountLabel,
    this.isActive,
    this.loggedIn,
    this.checkedAt,
    this.stale = false,
    this.refreshing = false,
    this.hasSnapshot,
    this.resetCreditsAvailable,
    this.email,
    this.planType,
    this.windows = const [],
    this.balance,
    this.antigravity,
    this.cooldown,
    this.cooldowns = const [],
    this.error,
  });

  final int? retryAfterMs;
  final String providerId;
  final String providerName;
  final String providerType;
  final String kind;
  final String? accountId;
  final String? accountLabel;
  final bool? isActive;
  final bool? loggedIn;
  final String? checkedAt;
  final bool stale;
  final bool refreshing;
  final bool? hasSnapshot;
  final int? resetCreditsAvailable;
  final String? email;
  final String? planType;
  final List<ProviderQuotaRateLimitWindow> windows;
  final ProviderQuotaBalanceSnapshot? balance;
  final ProviderQuotaAntigravitySnapshot? antigravity;
  final AccountCooldownView? cooldown;
  final List<AccountCooldownView> cooldowns;
  final String? error;

  bool get effectiveHasSnapshot =>
      hasSnapshot ??
      (balance != null ||
          windows.isNotEmpty ||
          email != null ||
          planType != null);

  String get itemKey =>
      '${Uri.encodeComponent(providerId)}:${Uri.encodeComponent(accountId ?? 'default')}';

  ProviderQuotaSummaryItem display({
    required bool busy,
    String? failure,
    ProviderQuotaSummaryItem? previous,
  }) {
    // 仅复用仍在同一账号下的数值，不能带入旧登录身份或当前账号标记。
    final old =
        (busy || failure != null) &&
            previous?.kind == kind &&
            loggedIn != false &&
            (email == null ||
                previous?.email == null ||
                email == previous?.email)
        ? previous
        : null;
    return ProviderQuotaSummaryItem(
      providerId: providerId,
      providerName: providerName,
      providerType: providerType,
      kind: kind,
      accountId: accountId,
      accountLabel: accountLabel,
      isActive: isActive,
      loggedIn: loggedIn,
      checkedAt: checkedAt,
      stale: stale || failure != null,
      refreshing: busy,
      error: failure,
      email: email,
      planType: planType,
      windows: windows.isEmpty ? old?.windows ?? windows : windows,
      balance: balance ?? old?.balance,
      antigravity: antigravity?.groups.isNotEmpty == true
          ? antigravity
          : old?.antigravity ?? antigravity,
      cooldown: cooldown,
      cooldowns: cooldowns,
      resetCreditsAvailable: resetCreditsAvailable,
      retryAfterMs: retryAfterMs,
    );
  }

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

  factory ProviderQuotaSummaryItem.fromJson(Map<String, dynamic> json) {
    final kind = json['kind']?.toString() ?? 'unsupported';
    final snapshot = json['snapshot'] is Map
        ? (json['snapshot'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final rawWindows = snapshot['windows'] as List? ?? const [];
    final antigravityJson = json['antigravity'] is Map
        ? (json['antigravity'] as Map).cast<String, dynamic>()
        : null;
    final antigravity = antigravityJson != null
        ? ProviderQuotaAntigravitySnapshot.fromJson(antigravityJson)
        : null;
    final resolvedAccountId =
        _optionalString(json['accountId']) ??
        antigravity?.accountId ??
        _optionalString(snapshot['accountId']);
    final resolvedAccountLabel =
        _optionalString(json['accountLabel']) ??
        antigravity?.accountLabel ??
        _optionalString(snapshot['accountLabel']);
    final resolvedIsActive = json['isActive'] is bool
        ? json['isActive'] as bool
        : antigravity?.isActive ??
              (snapshot['isActive'] is bool
                  ? snapshot['isActive'] as bool
                  : null);
    final resolvedLoggedIn = json['loggedIn'] is bool
        ? json['loggedIn'] as bool
        : antigravity?.loggedIn;
    final resolvedCheckedAt =
        _optionalString(json['checkedAt']) ??
        antigravity?.checkedAt ??
        _optionalString(snapshot['checkedAt']) ??
        _optionalString(snapshot['fetchedAt']);
    final resolvedStale =
        json['stale'] == true ||
        antigravity?.stale == true ||
        snapshot['stale'] == true;
    final resolvedRefreshing =
        json['refreshing'] == true ||
        antigravity?.refreshing == true ||
        snapshot['refreshing'] == true;
    final resolvedResetCreditsAvailable =
        (json['resetCreditsAvailable'] as num?)?.toInt() ??
        (snapshot['resetCreditsAvailable'] as num?)?.toInt();
    final rawCooldownList =
        json['cooldowns'] ??
        antigravityJson?['cooldowns'] ??
        snapshot['cooldowns'];
    final parsedCooldownList = rawCooldownList is List
        ? rawCooldownList
              .map(AccountCooldownView.tryParse)
              .whereType<AccountCooldownView>()
              .toList(growable: false)
        : const <AccountCooldownView>[];
    final parsedSingleCooldown = AccountCooldownView.tryParse(
      json['cooldown'] ?? antigravityJson?['cooldown'] ?? snapshot['cooldown'],
    );

    return ProviderQuotaSummaryItem(
      retryAfterMs: _positiveInt(json['retryAfterMs']),
      providerId: json['providerId']?.toString() ?? '',
      providerName: json['providerName']?.toString() ?? '',
      providerType: json['providerType']?.toString() ?? '',
      kind: kind,
      accountId: resolvedAccountId,
      accountLabel: resolvedAccountLabel,
      isActive: resolvedIsActive,
      loggedIn: resolvedLoggedIn,
      checkedAt: resolvedCheckedAt,
      stale: resolvedStale,
      refreshing: resolvedRefreshing,
      hasSnapshot: json['snapshot'] is Map,
      resetCreditsAvailable: resolvedResetCreditsAvailable,
      email: _optionalString(snapshot['email']),
      planType: _optionalString(snapshot['planType']),
      windows: kind == 'rate-limits'
          ? rawWindows
                .whereType<Map>()
                .map(
                  (item) => ProviderQuotaRateLimitWindow.fromJson(
                    item.cast<String, dynamic>(),
                  ),
                )
                .toList(growable: false)
          : const [],
      balance: kind == 'balance' && snapshot.isNotEmpty
          ? ProviderQuotaBalanceSnapshot.fromJson(snapshot)
          : null,
      antigravity: antigravity,
      cooldown: parsedSingleCooldown,
      cooldowns: parsedCooldownList,
      // 有效旧窗口的刷新错误放在快照里。窗口为空时不自行回填，避免复用过期或已换身份的额度。
      error:
          _optionalString(json['error']) ??
          (kind == 'rate-limits' ? _optionalString(snapshot['error']) : null),
    );
  }
}

class QuotaQuery {
  const QuotaQuery({this.batchId, this.after, this.target, this.abort});
  final String? batchId;
  final int? after;
  final ProviderQuotaSummaryItem? target;
  final Future<void>? abort;
}

class ProviderQuotaSummaryModel {
  const ProviderQuotaSummaryModel({
    required this.items,
    required this.fetchedAt,
    this.batchId,
    this.revision,
    this.pending,
    this.supportsAccountRefresh = false,
    this.retryAfterMs,
  });

  final List<ProviderQuotaSummaryItem> items;
  final String fetchedAt;
  final String? batchId;
  final int? revision, retryAfterMs;
  final bool? pending;
  final bool supportsAccountRefresh;
  ProviderQuotaSummaryModel withItems(List<ProviderQuotaSummaryItem> values) =>
      ProviderQuotaSummaryModel(
        items: values,
        fetchedAt: fetchedAt,
        batchId: batchId,
        revision: revision,
        pending: pending,
        supportsAccountRefresh: supportsAccountRefresh,
        retryAfterMs: retryAfterMs,
      );

  /// 为 Codex 官方多账号槽位精准匹配 `rate-limits` 条目（兼容 default / 空 accountId）。
  ProviderQuotaSummaryItem? matchCodexSlot({
    required String providerId,
    required String slotId,
    bool isDefaultSlot = false,
  }) => matchCodexRateLimitItem(
    items,
    providerId: providerId,
    slotId: slotId,
    isDefaultSlot: isDefaultSlot,
  );

  factory ProviderQuotaSummaryModel.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'] as List? ?? const [];
    return ProviderQuotaSummaryModel(
      batchId: _optionalString(json['batchId']),
      revision: (json['revision'] as num?)?.toInt(),
      pending: json['pending'] is bool ? json['pending'] as bool : null,
      supportsAccountRefresh: json['supportsAccountRefresh'] == true,
      retryAfterMs: _positiveInt(json['retryAfterMs']),
      items: rawItems
          .whereType<Map>()
          .map(
            (item) =>
                ProviderQuotaSummaryItem.fromJson(item.cast<String, dynamic>()),
          )
          .toList(growable: false),
      fetchedAt: json['fetchedAt']?.toString() ?? '',
    );
  }
}

ProviderQuotaSummaryItem? matchCodexRateLimitItem(
  List<ProviderQuotaSummaryItem> items, {
  required String providerId,
  required String slotId,
  bool isDefaultSlot = false,
}) {
  final targetSlot = slotId.trim();
  final candidates = items.where(
    (item) => item.providerId == providerId && item.kind == 'rate-limits',
  );
  for (final item in candidates) {
    final accId = item.accountId?.trim() ?? '';
    if (accId.isNotEmpty && accId == targetSlot) {
      return item;
    }
  }
  if (targetSlot == 'default' || isDefaultSlot) {
    for (final item in candidates) {
      final accId = item.accountId?.trim() ?? '';
      if (accId.isEmpty || accId == 'default') {
        return item;
      }
    }
  }
  return null;
}

ProviderUsageUnit? _parseUsageUnit(Object? value) {
  return switch (value?.toString().trim().toUpperCase()) {
    'USD' => ProviderUsageUnit.usd,
    'CNY' => ProviderUsageUnit.cny,
    'TOKENS' => ProviderUsageUnit.tokens,
    'CUSTOM' => ProviderUsageUnit.custom,
    _ => null,
  };
}

double _clampPercent(Object? value) {
  if (value is! num || !value.isFinite) return 0;
  return value.toDouble().clamp(0, 100);
}

double? _finiteDouble(Object? value) {
  if (value is! num || !value.isFinite) return null;
  return value.toDouble();
}

int? _positiveInt(Object? value) {
  if (value is! num || !value.isFinite) return null;
  final rounded = value.round();
  return rounded > 0 ? rounded : null;
}

DateTime? _parseResetDateTime(Object? value) {
  if (value is String) {
    final trimmed = value.trim();
    if (trimmed.isEmpty) return null;
    final parsed = DateTime.tryParse(trimmed);
    if (parsed == null || parsed.millisecondsSinceEpoch <= 86400000) {
      return null;
    }
    return parsed.toLocal();
  }
  if (value is num && value.isFinite) {
    final raw = value.toDouble();
    final ms = raw > 1e12 ? raw.round() : (raw * 1000).round();
    if (ms <= 86400000) return null;
    return DateTime.fromMillisecondsSinceEpoch(ms, isUtc: true).toLocal();
  }
  return null;
}

String? _optionalString(Object? value) {
  final text = value?.toString().trim() ?? '';
  return text.isEmpty ? null : text;
}
