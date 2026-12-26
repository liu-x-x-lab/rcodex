import 'leaderboard_honors.dart';

const String kLeaderboardAvatarProxyPrefix = '/console-api/leaderboard/avatars/';
final RegExp _sha256HexRe = RegExp(r'^[a-f0-9]{64}$');

/// 校验榜单头像代理路径：hash 必须是 64 位小写 hex 且 avatarUrl 严格等于代理路径。
String? validateLeaderboardAvatarProxyPath({
  String? avatarHash,
  String? avatarUrl,
}) {
  final hash = avatarHash?.trim() ?? '';
  if (!_sha256HexRe.hasMatch(hash)) return null;
  final expected = '$kLeaderboardAvatarProxyPrefix$hash';
  return avatarUrl?.trim() == expected ? expected : null;
}

/// 排行榜 4 种可见性状态，严格按 locked → disabled → public/private 判定。
enum LeaderboardVisibility { locked, disabled, publicOptIn, privateOptIn }

/// 榜单分页上限（按 publicCount 计算，最多 5 页 × 20 条 = 100 名）。
int leaderboardTotalPages(int publicCount, {int pageSize = 20}) {
  final effectiveSize = pageSize > 0 ? pageSize : 20;
  final clampedCount = publicCount.clamp(0, 100);
  if (clampedCount <= 0) return 1;
  return ((clampedCount - 1) ~/ effectiveSize) + 1;
}

/// 榜单开发者身份与头像信息。
class LeaderboardIdentityModel {
  const LeaderboardIdentityModel({
    required this.displayName,
    required this.avatarMode,
    this.avatarPresetId,
    this.avatarHash,
    this.avatarUrl,
  });

  final String displayName;
  final LeaderboardAvatarMode avatarMode;
  final String? avatarPresetId;
  final String? avatarHash;
  final String? avatarUrl;

  /// 仅当自定义头像同时通过 hash 与 avatarUrl 严格一致校验时返回合法代理路径。
  String? get validatedAvatarProxyPath {
    if (avatarMode != LeaderboardAvatarMode.custom) return null;
    return validateLeaderboardAvatarProxyPath(
      avatarHash: avatarHash,
      avatarUrl: avatarUrl,
    );
  }

  static LeaderboardIdentityModel fromJson(Map<String, dynamic> json) {
    final hash = _str(json['avatarHash']);
    final url = _str(json['avatarUrl']);
    return LeaderboardIdentityModel(
      displayName: _str(json['displayName']) ?? '',
      avatarMode: LeaderboardAvatarMode.parse(json['avatarMode']),
      avatarPresetId: _str(json['avatarPresetId']),
      avatarHash: hash,
      avatarUrl: url,
    );
  }
}

/// 流动王冠当前席位持有者。
class LeaderboardCrownHolderModel {
  const LeaderboardCrownHolderModel({
    required this.slot,
    required this.identity,
    required this.isMe,
    required this.metricValue,
    required this.metricLabel,
  });

  final int slot;
  final LeaderboardIdentityModel identity;
  final bool isMe;
  final num metricValue;
  final String metricLabel;

  static LeaderboardCrownHolderModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    return LeaderboardCrownHolderModel(
      slot: _nonNegInt(json['slot']) ?? 1,
      identity: LeaderboardIdentityModel.fromJson(json),
      isMe: json['isMe'] == true,
      metricValue: _num(json['metricValue']) ?? 0,
      metricLabel: json['metricLabel']?.toString().trim() ?? '',
    );
  }
}

/// 本人在某枚王冠上的永久碑文历史。
class LeaderboardCrownHistoryModel {
  const LeaderboardCrownHistoryModel({
    required this.holding,
    required this.heldCount,
    required this.bestDays,
    this.gapToSeatLabel,
  });

  final bool holding;
  final int heldCount;
  final int bestDays;
  final String? gapToSeatLabel;

  static LeaderboardCrownHistoryModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    return LeaderboardCrownHistoryModel(
      holding: json['holding'] == true,
      heldCount: _nonNegInt(json['heldCount']) ?? 0,
      bestDays: _nonNegInt(json['bestDays']) ?? 0,
      gapToSeatLabel: _str(json['gapToSeatLabel']),
    );
  }
}

/// 全服流动王冠条目（共 4 枚）。
class LeaderboardCrownItemModel {
  const LeaderboardCrownItemModel({
    required this.id,
    required this.name,
    required this.seats,
    required this.ruleText,
    required this.holders,
    this.myHistory,
  });

  final String id;
  final String name;
  final int seats;
  final String ruleText;
  final List<LeaderboardCrownHolderModel> holders;
  final LeaderboardCrownHistoryModel? myHistory;

  static LeaderboardCrownItemModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final id = _str(json['id']);
    if (id == null) return null;
    final holdersRaw = json['holders'];
    final holders = holdersRaw is List
        ? holdersRaw
              .map(LeaderboardCrownHolderModel.tryFromJson)
              .whereType<LeaderboardCrownHolderModel>()
              .toList(growable: false)
        : const <LeaderboardCrownHolderModel>[];
    return LeaderboardCrownItemModel(
      id: id,
      name: _str(json['name']) ?? id,
      seats: _nonNegInt(json['seats']) ?? 1,
      ruleText: json['ruleText']?.toString().trim() ?? '',
      holders: List<LeaderboardCrownHolderModel>.unmodifiable(holders),
      myHistory: LeaderboardCrownHistoryModel.tryFromJson(json['myHistory']),
    );
  }
}

/// 王冠易主事件。
class LeaderboardLostCrownEventModel {
  const LeaderboardLostCrownEventModel({
    required this.crownId,
    required this.crownName,
    required this.takenByName,
    required this.gapLabel,
    required this.lostAt,
  });

  final String crownId;
  final String crownName;
  final String takenByName;
  final String gapLabel;
  final String lostAt;

  String get dedupKey => '$crownId|$lostAt';

  static LeaderboardLostCrownEventModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final crownId = _str(json['crownId']);
    if (crownId == null) return null;
    return LeaderboardLostCrownEventModel(
      crownId: crownId,
      crownName: _str(json['crownName']) ?? crownId,
      takenByName: _str(json['takenByName']) ?? '',
      gapLabel: json['gapLabel']?.toString().trim() ?? '',
      lostAt: _str(json['lostAt']) ?? '',
    );
  }
}

/// 公开榜单单行记录。
class LeaderboardRowModel {
  const LeaderboardRowModel({
    required this.rank,
    required this.isMe,
    required this.rankTierId,
    required this.rankTierName,
    required this.rankWarning,
    required this.identity,
    required this.heldCrownIds,
    required this.totalTokens,
    this.cacheHitRate,
    required this.streakDays,
    required this.equippedBadges,
  });

  final int rank;
  final bool isMe;
  final String rankTierId;
  final String rankTierName;
  final bool rankWarning;
  final LeaderboardIdentityModel identity;
  final List<String> heldCrownIds;
  final int totalTokens;
  final double? cacheHitRate;
  final int streakDays;
  final List<LeaderboardBadgeSummaryModel> equippedBadges;

  /// cacheHitRate 服务端按 0..1 比例返回，展示时乘 100 四舍五入。
  int? get cacheHitPercent =>
      cacheHitRate == null ? null : (cacheHitRate! * 100).round().clamp(0, 100);

  static LeaderboardRowModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final rank = _nonNegInt(json['rank']);
    if (rank == null || rank <= 0) return null;
    return LeaderboardRowModel(
      rank: rank,
      isMe: json['isMe'] == true,
      rankTierId: _str(json['rankTierId']) ?? 'tier_origin',
      rankTierName: _str(json['rankTierName']) ?? '',
      rankWarning: json['rankWarning'] == true,
      identity: LeaderboardIdentityModel.fromJson(json),
      heldCrownIds: _stringList(json['heldCrownIds']),
      totalTokens: _nonNegInt(json['totalTokens']) ?? 0,
      cacheHitRate: _double(json['cacheHitRate']),
      streakDays: _nonNegInt(json['streakDays']) ?? 0,
      equippedBadges: _badgeList(json['equippedBadges']),
    );
  }
}

/// 本人在榜单上的状态快照。
class LeaderboardMeModel {
  const LeaderboardMeModel({
    required this.publicOptIn,
    this.rank,
    this.simulatedRank,
    this.beatPercent,
    this.gapToAbove,
    required this.rankStatus,
    required this.identity,
    required this.heldCrownIds,
    required this.totalTokens,
    this.cacheHitRate,
    required this.streakDays,
    required this.equippedBadges,
  });

  final bool publicOptIn;
  final int? rank;
  final int? simulatedRank;
  final double? beatPercent;
  final int? gapToAbove;
  final LeaderboardRankStatusModel rankStatus;
  final LeaderboardIdentityModel identity;
  final List<String> heldCrownIds;
  final int totalTokens;
  final double? cacheHitRate;
  final int streakDays;
  final List<LeaderboardBadgeSummaryModel> equippedBadges;

  int? get cacheHitPercent =>
      cacheHitRate == null ? null : (cacheHitRate! * 100).round().clamp(0, 100);

  LeaderboardMeModel copyWith({
    bool? publicOptIn,
    LeaderboardRankStatusModel? rankStatus,
    LeaderboardIdentityModel? identity,
    List<LeaderboardBadgeSummaryModel>? equippedBadges,
  }) {
    return LeaderboardMeModel(
      publicOptIn: publicOptIn ?? this.publicOptIn,
      rank: rank,
      simulatedRank: simulatedRank,
      beatPercent: beatPercent,
      gapToAbove: gapToAbove,
      rankStatus: rankStatus ?? this.rankStatus,
      identity: identity ?? this.identity,
      heldCrownIds: heldCrownIds,
      totalTokens: totalTokens,
      cacheHitRate: cacheHitRate,
      streakDays: streakDays,
      equippedBadges: equippedBadges ?? this.equippedBadges,
    );
  }

  static LeaderboardMeModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final rankStatus = LeaderboardRankStatusModel.tryFromJson(
      json['rankStatus'],
    );
    if (rankStatus == null) return null;
    return LeaderboardMeModel(
      publicOptIn: json['publicOptIn'] == true,
      rank: _positiveInt(json['rank']),
      simulatedRank: _positiveInt(json['simulatedRank']),
      beatPercent: _double(json['beatPercent']),
      gapToAbove: _nonNegInt(json['gapToAbove']),
      rankStatus: rankStatus,
      identity: LeaderboardIdentityModel.fromJson(json),
      heldCrownIds: _stringList(json['heldCrownIds']),
      totalTokens: _nonNegInt(json['totalTokens']) ?? 0,
      cacheHitRate: _double(json['cacheHitRate']),
      streakDays: _nonNegInt(json['streakDays']) ?? 0,
      equippedBadges: _badgeList(json['equippedBadges']),
    );
  }
}

/// 排行榜单页完整响应。
class LeaderboardBoardModel {
  const LeaderboardBoardModel({
    required this.period,
    required this.windowLabel,
    required this.updatedAt,
    required this.totalParticipants,
    required this.publicCount,
    required this.maxTokensInBoard,
    required this.page,
    required this.pageSize,
    required this.items,
    this.me,
    required this.crowns,
    required this.lostCrowns,
    required this.telemetryEnabled,
    required this.lockedByEnv,
    required this.tokenReportIntervalMinutes,
    this.lastSyncedAt,
    required this.syncCooldownRemainingSec,
  });

  final LeaderboardPeriod period;
  final String windowLabel;
  final String updatedAt;
  final int totalParticipants;
  final int publicCount;
  final int maxTokensInBoard;
  final int page;
  final int pageSize;
  final List<LeaderboardRowModel> items;
  final LeaderboardMeModel? me;
  final List<LeaderboardCrownItemModel> crowns;
  final List<LeaderboardLostCrownEventModel> lostCrowns;
  final bool telemetryEnabled;
  final bool lockedByEnv;
  final int tokenReportIntervalMinutes;
  final String? lastSyncedAt;
  final int syncCooldownRemainingSec;

  int get totalPages => leaderboardTotalPages(publicCount, pageSize: pageSize);

  LeaderboardVisibility get visibility {
    if (lockedByEnv) return LeaderboardVisibility.locked;
    if (!telemetryEnabled) return LeaderboardVisibility.disabled;
    return me?.publicOptIn == true
        ? LeaderboardVisibility.publicOptIn
        : LeaderboardVisibility.privateOptIn;
  }

  /// 是否允许在个人页展示未公开引导横幅。
  bool get canSuggestJoin => !lockedByEnv && me?.publicOptIn != true;

  LeaderboardBoardModel copyWith({
    LeaderboardMeModel? me,
    bool clearMe = false,
    bool? telemetryEnabled,
    bool? lockedByEnv,
    int? tokenReportIntervalMinutes,
    String? lastSyncedAt,
    int? syncCooldownRemainingSec,
    List<LeaderboardLostCrownEventModel>? lostCrowns,
  }) {
    return LeaderboardBoardModel(
      period: period,
      windowLabel: windowLabel,
      updatedAt: updatedAt,
      totalParticipants: totalParticipants,
      publicCount: publicCount,
      maxTokensInBoard: maxTokensInBoard,
      page: page,
      pageSize: pageSize,
      items: items,
      me: clearMe ? null : (me ?? this.me),
      crowns: crowns,
      lostCrowns: lostCrowns ?? this.lostCrowns,
      telemetryEnabled: telemetryEnabled ?? this.telemetryEnabled,
      lockedByEnv: lockedByEnv ?? this.lockedByEnv,
      tokenReportIntervalMinutes:
          tokenReportIntervalMinutes ?? this.tokenReportIntervalMinutes,
      lastSyncedAt: lastSyncedAt ?? this.lastSyncedAt,
      syncCooldownRemainingSec:
          syncCooldownRemainingSec ?? this.syncCooldownRemainingSec,
    );
  }

  static LeaderboardBoardModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final period = LeaderboardPeriod.tryParse(json['period']);
    final itemsRaw = json['items'];
    final crownsRaw = json['crowns'];
    // 核心结构（period、items、telemetryEnabled、lockedByEnv）必须存在，防止把错误 JSON 当成成功。
    if (period == null ||
        itemsRaw is! List ||
        json['telemetryEnabled'] is! bool ||
        json['lockedByEnv'] is! bool) {
      return null;
    }
    final items = itemsRaw
        .map(LeaderboardRowModel.tryFromJson)
        .whereType<LeaderboardRowModel>()
        .toList(growable: false);
    final crowns = crownsRaw is List
        ? crownsRaw
              .map(LeaderboardCrownItemModel.tryFromJson)
              .whereType<LeaderboardCrownItemModel>()
              .toList(growable: false)
        : const <LeaderboardCrownItemModel>[];
    final lostRaw = json['lostCrowns'];
    final lostCrowns = lostRaw is List
        ? lostRaw
              .map(LeaderboardLostCrownEventModel.tryFromJson)
              .whereType<LeaderboardLostCrownEventModel>()
              .toList(growable: false)
        : const <LeaderboardLostCrownEventModel>[];
    return LeaderboardBoardModel(
      period: period,
      windowLabel: json['windowLabel']?.toString().trim() ?? '',
      updatedAt: json['updatedAt']?.toString().trim() ?? '',
      totalParticipants: _nonNegInt(json['totalParticipants']) ?? 0,
      publicCount: _nonNegInt(json['publicCount']) ?? items.length,
      maxTokensInBoard: _nonNegInt(json['maxTokensInBoard']) ?? 0,
      page: _positiveInt(json['page']) ?? 1,
      pageSize: _positiveInt(json['pageSize']) ?? 20,
      items: List<LeaderboardRowModel>.unmodifiable(items),
      me: LeaderboardMeModel.tryFromJson(json['me']),
      crowns: List<LeaderboardCrownItemModel>.unmodifiable(crowns),
      lostCrowns: List<LeaderboardLostCrownEventModel>.unmodifiable(lostCrowns),
      telemetryEnabled: json['telemetryEnabled'] == true,
      lockedByEnv: json['lockedByEnv'] == true,
      tokenReportIntervalMinutes:
          _positiveInt(json['tokenReportIntervalMinutes']) ?? 360,
      lastSyncedAt: _str(json['lastSyncedAt']),
      syncCooldownRemainingSec:
          _nonNegInt(json['syncCooldownRemainingSec']) ?? 0,
    );
  }
}

String? _str(Object? raw) {
  if (raw == null) return null;
  final text = raw.toString().trim();
  return text.isEmpty ? null : text;
}

int? _int(Object? raw) {
  if (raw is int) return raw;
  if (raw is num && raw.isFinite) return raw.round();
  if (raw is String) return int.tryParse(raw.trim());
  return null;
}

int? _nonNegInt(Object? raw) {
  final value = _int(raw);
  return value != null && value >= 0 ? value : null;
}

int? _positiveInt(Object? raw) {
  final value = _int(raw);
  return value != null && value > 0 ? value : null;
}

num? _num(Object? raw) {
  if (raw is num && raw.isFinite) return raw;
  if (raw is String) return num.tryParse(raw.trim());
  return null;
}

double? _double(Object? raw) {
  if (raw is num && raw.isFinite) return raw.toDouble();
  if (raw is String) {
    final parsed = double.tryParse(raw.trim());
    return parsed != null && parsed.isFinite ? parsed : null;
  }
  return null;
}

List<String> _stringList(Object? raw) {
  if (raw is! List) return const [];
  return List<String>.unmodifiable(
    raw
        .map((item) => item?.toString().trim() ?? '')
        .where((item) => item.isNotEmpty),
  );
}

List<LeaderboardBadgeSummaryModel> _badgeList(Object? raw) {
  if (raw is! List) return const [];
  return List<LeaderboardBadgeSummaryModel>.unmodifiable(
    raw
        .map(LeaderboardBadgeSummaryModel.tryFromJson)
        .whereType<LeaderboardBadgeSummaryModel>(),
  );
}
