enum TokenUsagePeriod {
  today('today'),
  yesterday('yesterday'),
  thisWeek('this_week'),
  thisMonth('this_month'),
  sevenDays('7d'),
  thirtyDays('30d'),
  all('all'),
  date('date');

  const TokenUsagePeriod(this.apiValue);
  final String apiValue;
}

class TokenUsageBreakdownModel {
  const TokenUsageBreakdownModel({
    required this.totalTokens,
    required this.inputTokens,
    required this.cachedInputTokens,
    required this.outputTokens,
    required this.reasoningOutputTokens,
  });

  final int totalTokens;
  final int inputTokens;
  final int cachedInputTokens;
  final int outputTokens;
  final int reasoningOutputTokens;

  factory TokenUsageBreakdownModel.fromJson(Map<String, dynamic> json) {
    return TokenUsageBreakdownModel(
      totalTokens: _readInt(json['totalTokens']),
      inputTokens: _readInt(json['inputTokens']),
      cachedInputTokens: _readInt(json['cachedInputTokens']),
      outputTokens: _readInt(json['outputTokens']),
      reasoningOutputTokens: _readInt(json['reasoningOutputTokens']),
    );
  }
}

class TokenUsageTrendPointModel {
  const TokenUsageTrendPointModel({
    required this.key,
    required this.label,
    required this.tokens,
    this.inputTokens = 0,
    this.cachedInputTokens = 0,
    this.outputTokens = 0,
    this.reasoningOutputTokens = 0,
  });

  final String key;
  final String label;
  final int tokens;
  final int inputTokens;
  final int cachedInputTokens;
  final int outputTokens;
  final int reasoningOutputTokens;

  factory TokenUsageTrendPointModel.fromJson(Map<String, dynamic> json) {
    return TokenUsageTrendPointModel(
      key: json['key']?.toString() ?? '',
      label: json['label']?.toString() ?? '',
      tokens: _readInt(json['tokens']),
      inputTokens: _readInt(json['inputTokens']),
      cachedInputTokens: _readInt(json['cachedInputTokens']),
      outputTokens: _readInt(json['outputTokens']),
      reasoningOutputTokens: _readInt(json['reasoningOutputTokens']),
    );
  }
}

class TokenUsageMetricsModel {
  const TokenUsageMetricsModel({
    required this.activeSessions,
    required this.averageTokensPerSession,
    required this.medianTokensPerSession,
    required this.peakLabel,
    required this.peakTokens,
    required this.effectiveTokens,
    required this.cacheHitRate,
    required this.outputRate,
    required this.topThreeRate,
  });

  final int activeSessions;
  final int averageTokensPerSession;
  final int medianTokensPerSession;
  final String peakLabel;
  final int peakTokens;
  final int effectiveTokens;
  final double cacheHitRate;
  final double outputRate;
  final double topThreeRate;

  factory TokenUsageMetricsModel.fromJson(Map<String, dynamic> json) {
    return TokenUsageMetricsModel(
      activeSessions: _readInt(json['activeSessions']),
      averageTokensPerSession: _readInt(json['averageTokensPerSession']),
      medianTokensPerSession: _readInt(json['medianTokensPerSession']),
      peakLabel: json['peakLabel']?.toString() ?? '--',
      peakTokens: _readInt(json['peakTokens']),
      effectiveTokens: _readInt(json['effectiveTokens']),
      cacheHitRate: _readDouble(json['cacheHitRate']) ?? 0,
      outputRate: _readDouble(json['outputRate']) ?? 0,
      topThreeRate: _readDouble(json['topThreeRate']) ?? 0,
    );
  }
}

class TokenUsageModelUnitPricing {
  const TokenUsageModelUnitPricing({
    required this.canonicalId,
    required this.input,
    required this.output,
    this.cacheRead,
  });

  final String canonicalId;
  final double input;
  final double output;
  final double? cacheRead;

  factory TokenUsageModelUnitPricing.fromJson(Map<String, dynamic> json) {
    return TokenUsageModelUnitPricing(
      canonicalId: json['canonicalId']?.toString() ?? '',
      input: _readDouble(json['input']) ?? 0,
      output: _readDouble(json['output']) ?? 0,
      cacheRead: _readDouble(json['cacheRead']),
    );
  }
}

class TokenUsageEstimatedCostModel {
  const TokenUsageEstimatedCostModel({
    required this.currency,
    required this.amount,
    required this.cacheSavedAmount,
    required this.pricingSource,
    required this.matchedTokenPercent,
    this.pricingUpdatedAt,
  });

  final String currency;
  final double amount;
  final double cacheSavedAmount;
  final String pricingSource;
  final double matchedTokenPercent;
  final DateTime? pricingUpdatedAt;

  factory TokenUsageEstimatedCostModel.fromJson(Map<String, dynamic> json) {
    return TokenUsageEstimatedCostModel(
      currency: json['currency']?.toString() ?? 'USD',
      amount: _readDouble(json['amount']) ?? 0,
      cacheSavedAmount: _readDouble(json['cacheSavedAmount']) ?? 0,
      pricingSource: json['pricingSource']?.toString() ?? 'fallback',
      matchedTokenPercent: _readDouble(json['matchedTokenPercent']) ?? 0,
      pricingUpdatedAt: DateTime.tryParse(
        json['pricingUpdatedAt']?.toString() ?? '',
      ),
    );
  }
}

class TokenUsageSourceBreakdownModel {
  const TokenUsageSourceBreakdownModel({
    required this.id,
    required this.label,
    required this.sessionCount,
    required this.tokens,
    required this.sharePercent,
  });

  final String id;
  final String label;
  final int sessionCount;
  final int tokens;
  final double sharePercent;

  factory TokenUsageSourceBreakdownModel.fromJson(Map<String, dynamic> json) {
    return TokenUsageSourceBreakdownModel(
      id: json['id']?.toString() ?? '',
      label: json['label']?.toString() ?? '',
      sessionCount: _readInt(json['sessionCount']),
      tokens: _readInt(json['tokens']),
      sharePercent: _readDouble(json['sharePercent']) ?? 0,
    );
  }
}

class TokenUsageRankingModel {
  const TokenUsageRankingModel({
    required this.id,
    required this.label,
    required this.sublabel,
    required this.count,
    required this.tokens,
    this.sessionId,
    this.estimatedCostUsd,
    this.unitPricing,
  });

  final String id;
  final String label;
  final String sublabel;
  final int count;
  final int tokens;
  final String? sessionId;
  final double? estimatedCostUsd;
  final TokenUsageModelUnitPricing? unitPricing;

  factory TokenUsageRankingModel.fromJson(Map<String, dynamic> json) {
    final rawPricing = json['unitPricing'];
    return TokenUsageRankingModel(
      id: json['id']?.toString() ?? '',
      label: json['label']?.toString() ?? '',
      sublabel: json['sublabel']?.toString() ?? '',
      count: _readInt(json['count']),
      tokens: _readInt(json['tokens']),
      sessionId: json['sessionId']?.toString(),
      estimatedCostUsd: _readDouble(json['estimatedCostUsd']),
      unitPricing: rawPricing is Map
          ? TokenUsageModelUnitPricing.fromJson(
              rawPricing.cast<String, dynamic>(),
            )
          : null,
    );
  }
}

class TokenUsageSessionRankModel {
  const TokenUsageSessionRankModel({
    required this.sessionId,
    required this.title,
    required this.workspacePath,
    required this.tokens,
  });

  final String sessionId;
  final String title;
  final String workspacePath;
  final int tokens;

  factory TokenUsageSessionRankModel.fromJson(Map<String, dynamic> json) {
    return TokenUsageSessionRankModel(
      sessionId: json['sessionId']?.toString() ?? '',
      title: json['title']?.toString() ?? '',
      workspacePath: json['workspacePath']?.toString() ?? '',
      tokens: _readInt(json['tokens']),
    );
  }
}

class TokenUsageDailyActivityDayModel {
  const TokenUsageDailyActivityDayModel({
    required this.date,
    required this.tokens,
    this.sessionCount = 0,
  });

  final String date;
  final int tokens;
  final int sessionCount;

  factory TokenUsageDailyActivityDayModel.fromJson(Map<String, dynamic> json) {
    return TokenUsageDailyActivityDayModel(
      date: json['date']?.toString() ?? '',
      tokens: _readInt(json['tokens']),
      sessionCount: _readInt(json['sessionCount']),
    );
  }
}

class TokenUsageDailyActivityPeakModel {
  const TokenUsageDailyActivityPeakModel({
    required this.date,
    required this.tokens,
  });

  final String date;
  final int tokens;

  factory TokenUsageDailyActivityPeakModel.fromJson(Map<String, dynamic> json) {
    return TokenUsageDailyActivityPeakModel(
      date: json['date']?.toString() ?? '',
      tokens: _readInt(json['tokens']),
    );
  }
}

class TokenUsageDailyActivityModel {
  const TokenUsageDailyActivityModel({
    this.windowDays = 84,
    this.days = const [],
    this.currentStreak = 0,
    this.longestStreak = 0,
    this.activeDays = 0,
    this.peakDay,
  });

  final int windowDays;
  final List<TokenUsageDailyActivityDayModel> days;
  final int currentStreak;
  final int longestStreak;
  final int activeDays;
  final TokenUsageDailyActivityPeakModel? peakDay;

  factory TokenUsageDailyActivityModel.fromJson(Map<String, dynamic> json) {
    final rawPeak = json['peakDay'];
    return TokenUsageDailyActivityModel(
      windowDays: _readInt(json['windowDays']) > 0
          ? _readInt(json['windowDays'])
          : 84,
      days: ((json['days'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => TokenUsageDailyActivityDayModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      currentStreak: _readInt(json['currentStreak']),
      longestStreak: _readInt(json['longestStreak']),
      activeDays: _readInt(json['activeDays']),
      peakDay: rawPeak is Map
          ? TokenUsageDailyActivityPeakModel.fromJson(
              rawPeak.cast<String, dynamic>(),
            )
          : null,
    );
  }
}

class TokenUsageHourlyBucketModel {
  const TokenUsageHourlyBucketModel({
    required this.hour,
    required this.tokens,
    required this.sharePercent,
  });

  final int hour;
  final int tokens;
  final double sharePercent;

  factory TokenUsageHourlyBucketModel.fromJson(Map<String, dynamic> json) {
    return TokenUsageHourlyBucketModel(
      hour: _readInt(json['hour']).clamp(0, 23),
      tokens: _readInt(json['tokens']),
      sharePercent: _readDouble(json['sharePercent']) ?? 0,
    );
  }
}

class TokenUsageHourlyRhythmModel {
  const TokenUsageHourlyRhythmModel({this.buckets = const [], this.peakHour});

  final List<TokenUsageHourlyBucketModel> buckets;
  final TokenUsageHourlyBucketModel? peakHour;

  factory TokenUsageHourlyRhythmModel.fromJson(Map<String, dynamic> json) {
    final rawPeak = json['peakHour'];
    return TokenUsageHourlyRhythmModel(
      buckets: ((json['buckets'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => TokenUsageHourlyBucketModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      peakHour: rawPeak is Map
          ? TokenUsageHourlyBucketModel.fromJson(
              rawPeak.cast<String, dynamic>(),
            )
          : null,
    );
  }
}

class TokenUsageProviderBreakdownModel {
  const TokenUsageProviderBreakdownModel({
    required this.id,
    required this.label,
    required this.sessionCount,
    required this.tokens,
    required this.sharePercent,
    this.estimatedCostUsd,
  });

  final String id;
  final String label;
  final int sessionCount;
  final int tokens;
  final double sharePercent;
  final double? estimatedCostUsd;

  factory TokenUsageProviderBreakdownModel.fromJson(Map<String, dynamic> json) {
    return TokenUsageProviderBreakdownModel(
      id: json['id']?.toString() ?? '',
      label: json['label']?.toString() ?? '',
      sessionCount: _readInt(json['sessionCount']),
      tokens: _readInt(json['tokens']),
      sharePercent: _readDouble(json['sharePercent']) ?? 0,
      estimatedCostUsd: _readDouble(json['estimatedCostUsd']),
    );
  }
}

class TokenUsageDashboardModel {
  const TokenUsageDashboardModel({
    required this.period,
    required this.generatedAt,
    required this.totalTokens,
    required this.comparisonPercent,
    required this.breakdownAvailable,
    required this.breakdown,
    required this.metrics,
    required this.trend,
    required this.topSessions,
    required this.sessionRankings,
    required this.workspaceRankings,
    required this.modelRankings,
    this.estimatedCost,
    this.sourceBreakdown = const [],
    this.dailyActivity,
    this.hourlyRhythm,
    this.providerBreakdown = const [],
    this.isPeriodFallback = false,
    this.selectedDate,
  });

  final TokenUsagePeriod period;
  final DateTime? generatedAt;
  final int totalTokens;
  final double? comparisonPercent;
  final bool breakdownAvailable;
  final TokenUsageBreakdownModel breakdown;
  final TokenUsageMetricsModel metrics;
  final List<TokenUsageTrendPointModel> trend;
  final List<TokenUsageSessionRankModel> topSessions;
  final List<TokenUsageRankingModel> sessionRankings;
  final List<TokenUsageRankingModel> workspaceRankings;
  final List<TokenUsageRankingModel> modelRankings;
  final TokenUsageEstimatedCostModel? estimatedCost;
  final List<TokenUsageSourceBreakdownModel> sourceBreakdown;
  final TokenUsageDailyActivityModel? dailyActivity;
  final TokenUsageHourlyRhythmModel? hourlyRhythm;
  final List<TokenUsageProviderBreakdownModel> providerBreakdown;
  final bool isPeriodFallback;
  final String? selectedDate;

  bool get hasCacheRate => breakdownAvailable && breakdown.inputTokens > 0;

  TokenUsageDashboardModel copyWith({
    TokenUsagePeriod? period,
    bool? isPeriodFallback,
    String? selectedDate,
  }) {
    return TokenUsageDashboardModel(
      period: period ?? this.period,
      selectedDate: (period ?? this.period) == TokenUsagePeriod.date
          ? selectedDate ?? this.selectedDate
          : null,
      generatedAt: generatedAt,
      totalTokens: totalTokens,
      comparisonPercent: comparisonPercent,
      breakdownAvailable: breakdownAvailable,
      breakdown: breakdown,
      metrics: metrics,
      trend: trend,
      topSessions: topSessions,
      sessionRankings: sessionRankings,
      workspaceRankings: workspaceRankings,
      modelRankings: modelRankings,
      estimatedCost: estimatedCost,
      sourceBreakdown: sourceBreakdown,
      dailyActivity: dailyActivity,
      hourlyRhythm: hourlyRhythm,
      providerBreakdown: providerBreakdown,
      isPeriodFallback: isPeriodFallback ?? this.isPeriodFallback,
    );
  }

  factory TokenUsageDashboardModel.fromJson(Map<String, dynamic> json) {
    final periodValue = json['period']?.toString();
    final period = TokenUsagePeriod.values.firstWhere(
      (item) => item.apiValue == periodValue,
      orElse: () => TokenUsagePeriod.today,
    );
    final rawCost = json['estimatedCost'];
    final rawDaily = json['dailyActivity'];
    final rawHourly = json['hourlyRhythm'];
    return TokenUsageDashboardModel(
      period: period,
      selectedDate: json['selectedDate']?.toString(),
      generatedAt: DateTime.tryParse(json['generatedAt']?.toString() ?? ''),
      totalTokens: _readInt(json['totalTokens']),
      comparisonPercent: _readDouble(json['comparisonPercent']),
      breakdownAvailable: json['breakdownAvailable'] != false,
      breakdown: TokenUsageBreakdownModel.fromJson(
        ((json['breakdown'] as Map?) ?? const {}).cast<String, dynamic>(),
      ),
      metrics: TokenUsageMetricsModel.fromJson(
        ((json['metrics'] as Map?) ?? const {}).cast<String, dynamic>(),
      ),
      trend: ((json['trend'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => TokenUsageTrendPointModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      topSessions: ((json['topSessions'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => TokenUsageSessionRankModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      sessionRankings: _parseRankings(json, 'sessions'),
      workspaceRankings: _parseRankings(json, 'workspaces'),
      modelRankings: _parseRankings(json, 'models'),
      estimatedCost: rawCost is Map
          ? TokenUsageEstimatedCostModel.fromJson(
              rawCost.cast<String, dynamic>(),
            )
          : null,
      sourceBreakdown: ((json['sourceBreakdown'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => TokenUsageSourceBreakdownModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      dailyActivity: rawDaily is Map
          ? TokenUsageDailyActivityModel.fromJson(
              rawDaily.cast<String, dynamic>(),
            )
          : null,
      hourlyRhythm: rawHourly is Map
          ? TokenUsageHourlyRhythmModel.fromJson(
              rawHourly.cast<String, dynamic>(),
            )
          : null,
      providerBreakdown: ((json['providerBreakdown'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => TokenUsageProviderBreakdownModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      isPeriodFallback: json['isPeriodFallback'] == true,
    );
  }
}

List<TokenUsageRankingModel> _parseRankings(
  Map<String, dynamic> json,
  String key,
) {
  final rankings = ((json['rankings'] as Map?) ?? const {});
  return ((rankings[key] as List?) ?? const [])
      .whereType<Map>()
      .map(
        (item) => TokenUsageRankingModel.fromJson(item.cast<String, dynamic>()),
      )
      .toList(growable: false);
}

int _readInt(Object? value) {
  if (value is num) return value.toInt().clamp(0, 1 << 62);
  return int.tryParse(value?.toString() ?? '')?.clamp(0, 1 << 62) ?? 0;
}

double? _readDouble(Object? value) {
  if (value == null) return null;
  if (value is num) return value.toDouble();
  return double.tryParse(value.toString());
}
