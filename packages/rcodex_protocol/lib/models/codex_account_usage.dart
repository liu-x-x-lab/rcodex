class CodexRateLimitWindowModel {
  const CodexRateLimitWindowModel({
    required this.usedPercent,
    this.windowDurationMins,
    this.resetsAt,
  });

  final int usedPercent;
  final int? windowDurationMins;
  final int? resetsAt;

  DateTime? get resetTime => resetsAt == null
      ? null
      : DateTime.fromMillisecondsSinceEpoch(
          resetsAt! * 1000,
          isUtc: true,
        ).toLocal();

  factory CodexRateLimitWindowModel.fromJson(Map<String, dynamic> json) {
    return CodexRateLimitWindowModel(
      usedPercent: ((json['usedPercent'] as num?)?.toInt() ?? 0).clamp(0, 100),
      windowDurationMins: (json['windowDurationMins'] as num?)?.toInt(),
      resetsAt: (json['resetsAt'] as num?)?.toInt(),
    );
  }
}

class CodexRateLimitModel {
  const CodexRateLimitModel({
    required this.id,
    this.name,
    this.planType,
    this.primary,
    this.secondary,
    this.reachedType,
    this.spendControlReached,
  });

  final String id;
  final String? name;
  final String? planType;
  final CodexRateLimitWindowModel? primary;
  final CodexRateLimitWindowModel? secondary;
  final String? reachedType;
  final bool? spendControlReached;

  factory CodexRateLimitModel.fromJson(Map<String, dynamic> json) {
    return CodexRateLimitModel(
      id: json['id']?.toString() ?? '',
      name: _optionalString(json['name']),
      planType: _optionalString(json['planType']),
      primary: _optionalMap(
        json['primary'],
        CodexRateLimitWindowModel.fromJson,
      ),
      secondary: _optionalMap(
        json['secondary'],
        CodexRateLimitWindowModel.fromJson,
      ),
      reachedType: _optionalString(json['reachedType']),
      spendControlReached: json['spendControlReached'] is bool
          ? json['spendControlReached'] as bool
          : null,
    );
  }
}

class CodexAccountUsageSummaryModel {
  const CodexAccountUsageSummaryModel({
    this.lifetimeTokens,
    this.peakDailyTokens,
    this.longestRunningTurnSec,
    this.currentStreakDays,
    this.longestStreakDays,
  });

  final int? lifetimeTokens;
  final int? peakDailyTokens;
  final int? longestRunningTurnSec;
  final int? currentStreakDays;
  final int? longestStreakDays;

  bool get isEmpty =>
      lifetimeTokens == null &&
      peakDailyTokens == null &&
      longestRunningTurnSec == null &&
      currentStreakDays == null &&
      longestStreakDays == null;

  factory CodexAccountUsageSummaryModel.fromJson(Map<String, dynamic> json) {
    return CodexAccountUsageSummaryModel(
      lifetimeTokens: (json['lifetimeTokens'] as num?)?.toInt(),
      peakDailyTokens: (json['peakDailyTokens'] as num?)?.toInt(),
      longestRunningTurnSec: (json['longestRunningTurnSec'] as num?)?.toInt(),
      currentStreakDays: (json['currentStreakDays'] as num?)?.toInt(),
      longestStreakDays: (json['longestStreakDays'] as num?)?.toInt(),
    );
  }
}

class CodexDailyUsageModel {
  const CodexDailyUsageModel({required this.startDate, required this.tokens});

  final String startDate;
  final int tokens;

  factory CodexDailyUsageModel.fromJson(Map<String, dynamic> json) {
    return CodexDailyUsageModel(
      startDate: json['startDate']?.toString() ?? '',
      tokens: (json['tokens'] as num?)?.toInt() ?? 0,
    );
  }
}

class CodexAccountUsageModel {
  const CodexAccountUsageModel({
    required this.supported,
    required this.requiresOpenaiAuth,
    required this.rateLimits,
    required this.summary,
    required this.dailyUsage,
    required this.fetchedAt,
    this.accountType,
    this.planType,
    this.resetCreditsAvailable,
  });

  final bool supported;
  final String? accountType;
  final String? planType;
  final bool requiresOpenaiAuth;
  final List<CodexRateLimitModel> rateLimits;
  final int? resetCreditsAvailable;
  final CodexAccountUsageSummaryModel summary;
  final List<CodexDailyUsageModel> dailyUsage;
  final DateTime fetchedAt;

  factory CodexAccountUsageModel.fromJson(Map<String, dynamic> json) {
    return CodexAccountUsageModel(
      supported: json['supported'] == true,
      accountType: _optionalString(json['accountType']),
      planType: _optionalString(json['planType']),
      requiresOpenaiAuth: json['requiresOpenaiAuth'] == true,
      rateLimits: _mapList(json['rateLimits'], CodexRateLimitModel.fromJson),
      resetCreditsAvailable: (json['resetCreditsAvailable'] as num?)?.toInt(),
      summary: CodexAccountUsageSummaryModel.fromJson(
        ((json['summary'] as Map?) ?? const {}).cast<String, dynamic>(),
      ),
      dailyUsage: _mapList(json['dailyUsage'], CodexDailyUsageModel.fromJson),
      fetchedAt:
          DateTime.tryParse(json['fetchedAt']?.toString() ?? '')?.toLocal() ??
          DateTime.fromMillisecondsSinceEpoch(0),
    );
  }
}

String? _optionalString(Object? value) {
  final text = value?.toString().trim() ?? '';
  return text.isEmpty ? null : text;
}

T? _optionalMap<T>(
  Object? value,
  T Function(Map<String, dynamic> json) parser,
) {
  return value is Map ? parser(value.cast<String, dynamic>()) : null;
}

List<T> _mapList<T>(
  Object? value,
  T Function(Map<String, dynamic> json) parser,
) {
  return ((value as List?) ?? const [])
      .whereType<Map>()
      .map((item) => parser(item.cast<String, dynamic>()))
      .toList(growable: false);
}
