/// 排行榜统计周期。
enum LeaderboardPeriod {
  today('today'),
  week('week'),
  all('all');

  const LeaderboardPeriod(this.apiValue);

  final String apiValue;

  static LeaderboardPeriod? tryParse(Object? raw) {
    final value = raw?.toString().trim().toLowerCase();
    for (final item in values) {
      if (item.apiValue == value) return item;
    }
    return null;
  }
}

/// 排行榜头像模式。
enum LeaderboardAvatarMode {
  defaultAvatar('default'),
  preset('preset'),
  custom('custom');

  const LeaderboardAvatarMode(this.apiValue);

  final String apiValue;

  static LeaderboardAvatarMode parse(Object? raw) {
    final value = raw?.toString().trim().toLowerCase();
    for (final item in values) {
      if (item.apiValue == value) return item;
    }
    return LeaderboardAvatarMode.defaultAvatar;
  }
}

/// 佩戴或解锁徽章的轻量摘要。
class LeaderboardBadgeSummaryModel {
  const LeaderboardBadgeSummaryModel({
    required this.id,
    required this.name,
    this.stage,
  });

  final String id;
  final String name;
  final int? stage;

  static LeaderboardBadgeSummaryModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final id = _readNonEmptyString(json['id']);
    if (id == null) return null;
    final name = _readNonEmptyString(json['name']) ?? id;
    return LeaderboardBadgeSummaryModel(
      id: id,
      name: name,
      stage: _readInt(json['stage']),
    );
  }
}

/// 保级预警状态。
class LeaderboardRankWarningModel {
  const LeaderboardRankWarningModel({
    required this.active,
    required this.remainingMs,
    required this.gapTokens,
    required this.reason,
  });

  final bool active;
  final int remainingMs;
  final int gapTokens;
  final String reason;

  static LeaderboardRankWarningModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    return LeaderboardRankWarningModel(
      active: json['active'] == true,
      remainingMs: _readNonNegInt(json['remainingMs']) ?? 0,
      gapTokens: _readNonNegInt(json['gapTokens']) ?? 0,
      reason: json['reason']?.toString().trim() ?? '',
    );
  }
}

/// 休假冻结保护状态。
class LeaderboardRankFreezeModel {
  const LeaderboardRankFreezeModel({
    required this.active,
    this.frozenUntil,
    required this.remainingMs,
    required this.quotaRemaining,
    required this.quotaTotal,
  });

  final bool active;
  final String? frozenUntil;
  final int remainingMs;
  final int quotaRemaining;
  final int quotaTotal;

  static LeaderboardRankFreezeModel fromJsonOrDefault(Object? raw) {
    if (raw is! Map) {
      return const LeaderboardRankFreezeModel(
        active: false,
        remainingMs: 0,
        quotaRemaining: 0,
        quotaTotal: 2,
      );
    }
    final json = raw.cast<String, dynamic>();
    return LeaderboardRankFreezeModel(
      active: json['active'] == true,
      frozenUntil: _readNonEmptyString(json['frozenUntil']),
      remainingMs: _readNonNegInt(json['remainingMs']) ?? 0,
      quotaRemaining: _readNonNegInt(json['quotaRemaining']) ?? 0,
      quotaTotal: _readNonNegInt(json['quotaTotal']) ?? 2,
    );
  }
}

/// 赛季月度最高段位记录。
class LeaderboardSeasonHistoryEntryModel {
  const LeaderboardSeasonHistoryEntryModel({
    required this.month,
    required this.peakTierId,
    required this.peakTierName,
  });

  final String month;
  final String peakTierId;
  final String peakTierName;

  static LeaderboardSeasonHistoryEntryModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final month = _readNonEmptyString(json['month']);
    final peakTierId = _readNonEmptyString(json['peakTierId']);
    if (month == null || peakTierId == null) return null;
    return LeaderboardSeasonHistoryEntryModel(
      month: month,
      peakTierId: peakTierId,
      peakTierName: _readNonEmptyString(json['peakTierName']) ?? peakTierId,
    );
  }
}

/// 段位状态摘要（全部以服务端为准，客户端不虚构阈值或剩余时间）。
class LeaderboardRankStatusModel {
  const LeaderboardRankStatusModel({
    required this.tierId,
    required this.tierName,
    required this.rolling7dTokens,
    this.percentileTop,
    this.nextTierId,
    this.nextTierName,
    this.nextTierGapTokens,
    this.warning,
    required this.freeze,
    this.seasonHistory = const [],
  });

  final String tierId;
  final String tierName;
  final int rolling7dTokens;
  final double? percentileTop;
  final String? nextTierId;
  final String? nextTierName;
  final int? nextTierGapTokens;
  final LeaderboardRankWarningModel? warning;
  final LeaderboardRankFreezeModel freeze;
  final List<LeaderboardSeasonHistoryEntryModel> seasonHistory;

  static LeaderboardRankStatusModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final tierId = _readNonEmptyString(json['tierId']);
    if (tierId == null) return null;
    final historyRaw = json['seasonHistory'];
    final history = historyRaw is List
        ? historyRaw
              .map(LeaderboardSeasonHistoryEntryModel.tryFromJson)
              .whereType<LeaderboardSeasonHistoryEntryModel>()
              .toList(growable: false)
        : const <LeaderboardSeasonHistoryEntryModel>[];
    return LeaderboardRankStatusModel(
      tierId: tierId,
      tierName: _readNonEmptyString(json['tierName']) ?? tierId,
      rolling7dTokens: _readNonNegInt(json['rolling7dTokens']) ?? 0,
      percentileTop: _readDouble(json['percentileTop']),
      nextTierId: _readNonEmptyString(json['nextTierId']),
      nextTierName: _readNonEmptyString(json['nextTierName']),
      nextTierGapTokens: _readNonNegInt(json['nextTierGapTokens']),
      warning: LeaderboardRankWarningModel.tryFromJson(json['warning']),
      freeze: LeaderboardRankFreezeModel.fromJsonOrDefault(json['freeze']),
      seasonHistory: history,
    );
  }
}

/// 进化主章的单个阶梯节点（I–V）。
class LeaderboardMasteryStageModel {
  const LeaderboardMasteryStageModel({
    required this.stage,
    required this.numeral,
    required this.target,
    required this.targetLabel,
    required this.materialName,
    required this.reached,
  });

  final int stage;
  final String numeral;
  final num target;
  final String targetLabel;
  final String materialName;
  final bool reached;

  static LeaderboardMasteryStageModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final stage = _readInt(json['stage']);
    if (stage == null || stage < 1 || stage > 5) return null;
    return LeaderboardMasteryStageModel(
      stage: stage,
      numeral: _readNonEmptyString(json['numeral']) ?? '$stage',
      target: _readNum(json['target']) ?? 0,
      targetLabel: json['targetLabel']?.toString().trim() ?? '',
      materialName: json['materialName']?.toString().trim() ?? '',
      reached: json['reached'] == true,
    );
  }
}

/// 进化主章徽章（5 套 × 5 阶）。
class LeaderboardMasteryBadgeModel {
  const LeaderboardMasteryBadgeModel({
    required this.id,
    required this.name,
    required this.description,
    required this.ruleHint,
    required this.stage,
    required this.maxStage,
    required this.equipped,
    this.unlockedAt,
    required this.unlockRate,
    required this.currentValue,
    this.nextStageTarget,
    required this.progressRatio,
    required this.progressLabel,
    required this.stages,
  });

  final String id;
  final String name;
  final String description;
  final String ruleHint;
  final int stage;
  final int maxStage;
  final bool equipped;
  final String? unlockedAt;
  final double unlockRate;
  final num currentValue;
  final num? nextStageTarget;
  final double progressRatio;
  final String progressLabel;
  final List<LeaderboardMasteryStageModel> stages;

  bool get unlocked => stage > 0;

  LeaderboardMasteryBadgeModel copyWith({bool? equipped}) {
    return LeaderboardMasteryBadgeModel(
      id: id,
      name: name,
      description: description,
      ruleHint: ruleHint,
      stage: stage,
      maxStage: maxStage,
      equipped: equipped ?? this.equipped,
      unlockedAt: unlockedAt,
      unlockRate: unlockRate,
      currentValue: currentValue,
      nextStageTarget: nextStageTarget,
      progressRatio: progressRatio,
      progressLabel: progressLabel,
      stages: stages,
    );
  }

  static LeaderboardMasteryBadgeModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final id = _readNonEmptyString(json['id']);
    if (id == null) return null;
    final stagesRaw = json['stages'];
    final stages = stagesRaw is List
        ? stagesRaw
              .map(LeaderboardMasteryStageModel.tryFromJson)
              .whereType<LeaderboardMasteryStageModel>()
              .toList(growable: false)
        : const <LeaderboardMasteryStageModel>[];
    return LeaderboardMasteryBadgeModel(
      id: id,
      name: _readNonEmptyString(json['name']) ?? id,
      description: json['description']?.toString().trim() ?? '',
      ruleHint: json['ruleHint']?.toString().trim() ?? '',
      stage: (_readNonNegInt(json['stage']) ?? 0).clamp(0, 5),
      maxStage: _readNonNegInt(json['maxStage']) ?? 5,
      equipped: json['equipped'] == true,
      unlockedAt: _readNonEmptyString(json['unlockedAt']),
      unlockRate: (_readDouble(json['unlockRate']) ?? 0).clamp(0.0, 100.0),
      currentValue: _readNum(json['currentValue']) ?? 0,
      nextStageTarget: _readNum(json['nextStageTarget']),
      progressRatio: (_readDouble(json['progressRatio']) ?? 0).clamp(0.0, 1.0),
      progressLabel: json['progressLabel']?.toString().trim() ?? '',
      stages: stages,
    );
  }
}

/// 复合挑战进度。
class LeaderboardChallengeProgressModel {
  const LeaderboardChallengeProgressModel({
    required this.current,
    required this.target,
    required this.ratio,
    required this.label,
  });

  final num current;
  final num target;
  final double ratio;
  final String label;

  static LeaderboardChallengeProgressModel fromJsonOrDefault(Object? raw) {
    if (raw is! Map) {
      return const LeaderboardChallengeProgressModel(
        current: 0,
        target: 0,
        ratio: 0,
        label: '',
      );
    }
    final json = raw.cast<String, dynamic>();
    final current = _readNum(json['current']) ?? 0;
    final target = _readNum(json['target']) ?? 0;
    final rawRatio = _readDouble(json['ratio']);
    final ratio = rawRatio != null
        ? rawRatio.clamp(0.0, 1.0)
        : (target > 0 ? (current / target).clamp(0.0, 1.0) : 0.0);
    return LeaderboardChallengeProgressModel(
      current: current,
      target: target,
      ratio: ratio,
      label: json['label']?.toString().trim() ?? '',
    );
  }
}

/// 复合挑战徽章（6 枚）。
class LeaderboardChallengeBadgeModel {
  const LeaderboardChallengeBadgeModel({
    required this.id,
    required this.name,
    required this.description,
    required this.ruleHint,
    required this.unlocked,
    required this.equipped,
    this.unlockedAt,
    required this.unlockRate,
    required this.progress,
  });

  final String id;
  final String name;
  final String description;
  final String ruleHint;
  final bool unlocked;
  final bool equipped;
  final String? unlockedAt;
  final double unlockRate;
  final LeaderboardChallengeProgressModel progress;

  LeaderboardChallengeBadgeModel copyWith({bool? equipped}) {
    return LeaderboardChallengeBadgeModel(
      id: id,
      name: name,
      description: description,
      ruleHint: ruleHint,
      unlocked: unlocked,
      equipped: equipped ?? this.equipped,
      unlockedAt: unlockedAt,
      unlockRate: unlockRate,
      progress: progress,
    );
  }

  static LeaderboardChallengeBadgeModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final id = _readNonEmptyString(json['id']);
    if (id == null) return null;
    return LeaderboardChallengeBadgeModel(
      id: id,
      name: _readNonEmptyString(json['name']) ?? id,
      description: json['description']?.toString().trim() ?? '',
      ruleHint: json['ruleHint']?.toString().trim() ?? '',
      unlocked: json['unlocked'] == true,
      equipped: json['equipped'] == true,
      unlockedAt: _readNonEmptyString(json['unlockedAt']),
      unlockRate: (_readDouble(json['unlockRate']) ?? 0).clamp(0.0, 100.0),
      progress: LeaderboardChallengeProgressModel.fromJsonOrDefault(
        json['progress'],
      ),
    );
  }
}

/// 成就馆 v3 全量视图。
class LeaderboardBadgeShowcaseModel {
  const LeaderboardBadgeShowcaseModel({
    required this.version,
    required this.unlockedCount,
    required this.equippedIds,
    required this.masteryTotalStages,
    required this.masteryUnlockedStages,
    required this.challengeTotal,
    required this.challengeUnlocked,
    required this.rankStatus,
    required this.masteryBadges,
    required this.challengeBadges,
  });

  final int version;
  final int unlockedCount;
  final List<String> equippedIds;
  final int masteryTotalStages;
  final int masteryUnlockedStages;
  final int challengeTotal;
  final int challengeUnlocked;
  final LeaderboardRankStatusModel rankStatus;
  final List<LeaderboardMasteryBadgeModel> masteryBadges;
  final List<LeaderboardChallengeBadgeModel> challengeBadges;

  LeaderboardBadgeShowcaseModel copyWith({
    List<String>? equippedIds,
    LeaderboardRankStatusModel? rankStatus,
    List<LeaderboardMasteryBadgeModel>? masteryBadges,
    List<LeaderboardChallengeBadgeModel>? challengeBadges,
  }) {
    final nextEquipped = equippedIds ?? this.equippedIds;
    final nextEquippedSet = nextEquipped.toSet();
    return LeaderboardBadgeShowcaseModel(
      version: 3,
      unlockedCount: unlockedCount,
      equippedIds: List<String>.unmodifiable(nextEquipped),
      masteryTotalStages: masteryTotalStages,
      masteryUnlockedStages: masteryUnlockedStages,
      challengeTotal: challengeTotal,
      challengeUnlocked: challengeUnlocked,
      rankStatus: rankStatus ?? this.rankStatus,
      masteryBadges:
          masteryBadges ??
          this.masteryBadges
              .map((b) => b.copyWith(equipped: nextEquippedSet.contains(b.id)))
              .toList(growable: false),
      challengeBadges:
          challengeBadges ??
          this.challengeBadges
              .map((b) => b.copyWith(equipped: nextEquippedSet.contains(b.id)))
              .toList(growable: false),
    );
  }

  static LeaderboardBadgeShowcaseModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final version = _readInt(json['version']);
    final rankStatus = LeaderboardRankStatusModel.tryFromJson(
      json['rankStatus'],
    );
    final masteryRaw = json['masteryBadges'];
    final challengeRaw = json['challengeBadges'];
    // 核心结构缺失或版本不兼容时返回 null，交由调用方进入局部不兼容态。
    if (version != 3 ||
        rankStatus == null ||
        masteryRaw is! List ||
        challengeRaw is! List) {
      return null;
    }
    final equippedRaw = json['equippedIds'];
    final equippedIds = equippedRaw is List
        ? equippedRaw
              .map((item) => item?.toString().trim() ?? '')
              .where((item) => item.isNotEmpty)
              .toList(growable: false)
        : const <String>[];
    final masteryBadges = masteryRaw
        .map(LeaderboardMasteryBadgeModel.tryFromJson)
        .whereType<LeaderboardMasteryBadgeModel>()
        .toList(growable: false);
    final challengeBadges = challengeRaw
        .map(LeaderboardChallengeBadgeModel.tryFromJson)
        .whereType<LeaderboardChallengeBadgeModel>()
        .toList(growable: false);
    return LeaderboardBadgeShowcaseModel(
      version: 3,
      unlockedCount: _readNonNegInt(json['unlockedCount']) ?? 0,
      equippedIds: List<String>.unmodifiable(equippedIds),
      masteryTotalStages: _readNonNegInt(json['masteryTotalStages']) ?? 25,
      masteryUnlockedStages: _readNonNegInt(json['masteryUnlockedStages']) ?? 0,
      challengeTotal: _readNonNegInt(json['challengeTotal']) ?? 6,
      challengeUnlocked: _readNonNegInt(json['challengeUnlocked']) ?? 0,
      rankStatus: rankStatus,
      masteryBadges: List<LeaderboardMasteryBadgeModel>.unmodifiable(
        masteryBadges,
      ),
      challengeBadges: List<LeaderboardChallengeBadgeModel>.unmodifiable(
        challengeBadges,
      ),
    );
  }
}

String? _readNonEmptyString(Object? raw) {
  if (raw == null) return null;
  final text = raw.toString().trim();
  return text.isEmpty ? null : text;
}

int? _readInt(Object? raw) {
  if (raw is int) return raw;
  if (raw is num && raw.isFinite) return raw.round();
  if (raw is String) return int.tryParse(raw.trim());
  return null;
}

int? _readNonNegInt(Object? raw) {
  final value = _readInt(raw);
  return value != null && value >= 0 ? value : null;
}

num? _readNum(Object? raw) {
  if (raw is num && raw.isFinite) return raw;
  if (raw is String) return num.tryParse(raw.trim());
  return null;
}

double? _readDouble(Object? raw) {
  if (raw is num && raw.isFinite) return raw.toDouble();
  if (raw is String) {
    final parsed = double.tryParse(raw.trim());
    return parsed != null && parsed.isFinite ? parsed : null;
  }
  return null;
}
