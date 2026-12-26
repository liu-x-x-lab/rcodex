import 'dart:typed_data';

import 'leaderboard_board.dart';
import 'leaderboard_honors.dart';

/// Gateway 允许的匿名统计自动上报周期（分钟）。
const List<int> kLeaderboardReportIntervals = <int>[60, 180, 360, 1440];

/// 匿名统计与上报周期配置（对应 GET/POST /console-api/usage-report）。
class UsageReportSettingsModel {
  const UsageReportSettingsModel({
    required this.enabled,
    required this.lockedByEnv,
    required this.tokenReportIntervalMinutes,
    this.lastReportedAt,
  });

  final bool enabled;
  final bool lockedByEnv;
  final int tokenReportIntervalMinutes;
  final String? lastReportedAt;

  static UsageReportSettingsModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    if (json['enabled'] is! bool || json['lockedByEnv'] is! bool) {
      return null;
    }
    final intervalRaw = json['tokenReportIntervalMinutes'];
    final interval = intervalRaw is int
        ? intervalRaw
        : int.tryParse(intervalRaw?.toString() ?? '');
    if (interval == null || interval <= 0) {
      return null;
    }
    final last = json['lastReportedAt']?.toString().trim();
    return UsageReportSettingsModel(
      enabled: json['enabled'] == true,
      lockedByEnv: json['lockedByEnv'] == true,
      tokenReportIntervalMinutes: interval,
      lastReportedAt: last != null && last.isNotEmpty ? last : null,
    );
  }
}

/// 更新匿名统计配置的请求体（只发送变更字段，至少包含一项）。
class UsageReportPatchInput {
  const UsageReportPatchInput({this.enabled, this.tokenReportIntervalMinutes});

  final bool? enabled;
  final int? tokenReportIntervalMinutes;

  bool get isEmpty => enabled == null && tokenReportIntervalMinutes == null;

  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      if (enabled != null) 'enabled': enabled,
      if (tokenReportIntervalMinutes != null)
        'tokenReportIntervalMinutes': tokenReportIntervalMinutes,
    };
  }
}

/// 更新排行榜公开名片/佩戴徽章的请求体（严格白名单 5 字段）。
class LeaderboardProfilePatchInput {
  const LeaderboardProfilePatchInput({
    this.enableTelemetry,
    this.publicOptIn,
    this.displayName,
    this.syncFromAccountProfile,
    this.equippedBadgeIds,
  });

  final bool? enableTelemetry;
  final bool? publicOptIn;
  final String? displayName;
  final bool? syncFromAccountProfile;
  final List<String>? equippedBadgeIds;

  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      if (enableTelemetry != null) 'enableTelemetry': enableTelemetry,
      if (publicOptIn != null) 'publicOptIn': publicOptIn,
      if (displayName != null) 'displayName': displayName,
      if (syncFromAccountProfile != null)
        'syncFromAccountProfile': syncFromAccountProfile,
      if (equippedBadgeIds != null) 'equippedBadgeIds': equippedBadgeIds,
    };
  }
}

/// PATCH /console-api/leaderboard/profile 响应。
/// 撤榜或仅开启统计时部分字段可能省略，调用方应以真实回执为准。
class LeaderboardProfileUpdateResultModel {
  const LeaderboardProfileUpdateResultModel({
    required this.ok,
    this.publicOptIn,
    this.displayName,
    this.equippedBadgeIds,
    this.telemetryEnabled,
    this.lockedByEnv,
    this.tokenReportIntervalMinutes,
  });

  final bool ok;
  final bool? publicOptIn;
  final String? displayName;
  final List<String>? equippedBadgeIds;
  final bool? telemetryEnabled;
  final bool? lockedByEnv;
  final int? tokenReportIntervalMinutes;

  static LeaderboardProfileUpdateResultModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    if (json['ok'] != true) return null;
    final profileRaw = json['profile'];
    final profile = profileRaw is Map ? profileRaw.cast<String, dynamic>() : null;
    final equippedRaw = profile?['equippedBadgeIds'];
    final equipped = equippedRaw is List
        ? List<String>.unmodifiable(
            equippedRaw
                .map((item) => item?.toString().trim() ?? '')
                .where((item) => item.isNotEmpty),
          )
        : null;
    final intervalRaw = json['tokenReportIntervalMinutes'];
    final interval = intervalRaw is int
        ? intervalRaw
        : int.tryParse(intervalRaw?.toString() ?? '');
    final name = profile?['displayName']?.toString().trim();
    return LeaderboardProfileUpdateResultModel(
      ok: true,
      publicOptIn: profile?['publicOptIn'] is bool
          ? profile!['publicOptIn'] as bool
          : null,
      displayName: name != null && name.isNotEmpty ? name : null,
      equippedBadgeIds: equipped,
      telemetryEnabled: json['telemetryEnabled'] is bool
          ? json['telemetryEnabled'] as bool
          : null,
      lockedByEnv: json['lockedByEnv'] is bool
          ? json['lockedByEnv'] as bool
          : null,
      tokenReportIntervalMinutes: interval,
    );
  }
}

/// POST /console-api/leaderboard/sync 响应。
class LeaderboardSyncResultModel {
  const LeaderboardSyncResultModel({
    required this.ok,
    this.syncedAt,
    required this.lostCrowns,
    required this.newlyUnlockedBadges,
    this.reportedDays,
  });

  final bool ok;
  final String? syncedAt;
  final List<LeaderboardLostCrownEventModel> lostCrowns;
  final List<LeaderboardBadgeSummaryModel> newlyUnlockedBadges;
  final int? reportedDays;

  static LeaderboardSyncResultModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    if (json['ok'] != true) return null;
    final lostRaw = json['lostCrowns'];
    final badgesRaw = json['newlyUnlockedBadges'];
    final reportedRaw = json['reportedDays'];
    final reportedDays = reportedRaw is int
        ? reportedRaw
        : int.tryParse(reportedRaw?.toString() ?? '');
    final syncedAt = json['syncedAt']?.toString().trim();
    return LeaderboardSyncResultModel(
      ok: true,
      syncedAt: syncedAt != null && syncedAt.isNotEmpty ? syncedAt : null,
      lostCrowns: lostRaw is List
          ? List<LeaderboardLostCrownEventModel>.unmodifiable(
              lostRaw
                  .map(LeaderboardLostCrownEventModel.tryFromJson)
                  .whereType<LeaderboardLostCrownEventModel>(),
            )
          : const [],
      newlyUnlockedBadges: badgesRaw is List
          ? List<LeaderboardBadgeSummaryModel>.unmodifiable(
              badgesRaw
                  .map(LeaderboardBadgeSummaryModel.tryFromJson)
                  .whereType<LeaderboardBadgeSummaryModel>(),
            )
          : const [],
      reportedDays: reportedDays,
    );
  }
}

/// POST /console-api/leaderboard/freeze 响应。
class LeaderboardFreezeResultModel {
  const LeaderboardFreezeResultModel({required this.ok, required this.rank});

  final bool ok;
  final LeaderboardRankStatusModel rank;

  static LeaderboardFreezeResultModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    if (json['ok'] != true) return null;
    final rank = LeaderboardRankStatusModel.tryFromJson(json['rank']);
    if (rank == null) return null;
    return LeaderboardFreezeResultModel(ok: true, rank: rank);
  }
}

/// PUT /console-api/leaderboard/avatar 响应。
class LeaderboardAvatarUploadResultModel {
  const LeaderboardAvatarUploadResultModel({
    required this.ok,
    required this.avatarHash,
  });

  final bool ok;
  final String avatarHash;

  static LeaderboardAvatarUploadResultModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    if (json['ok'] != true) return null;
    final hash = json['avatarHash']?.toString().trim() ?? '';
    if (!RegExp(r'^[a-f0-9]{64}$').hasMatch(hash)) return null;
    return LeaderboardAvatarUploadResultModel(ok: true, avatarHash: hash);
  }
}

/// GET /console-api/leaderboard/avatars/{hash} 校验后的二进制结果。
class LeaderboardAvatarBinaryModel {
  const LeaderboardAvatarBinaryModel({
    required this.bytes,
    required this.contentType,
    required this.sha256Hex,
  });

  final Uint8List bytes;
  final String contentType;
  final String sha256Hex;
}

/// 榜单昵称校验（对齐 Console `validNickname` / `validPublicName` 规则）。
class LeaderboardNameValidator {
  const LeaderboardNameValidator._();

  static final RegExp _forbiddenPattern = RegExp(
    r'https?:|://|www\.|[.。][a-z]{2,}|博彩|招嫖|加微信|代开发票',
    caseSensitive: false,
    unicode: true,
  );

  static final RegExp _controlOrSeparatorPattern = RegExp(
    r'[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB]',
    unicode: true,
  );

  /// 近似 NFKC 兼容性折叠：全角 ASCII、全角空白与常见兼容空白。
  static String normalizeCompatibility(String value) {
    final buffer = StringBuffer();
    for (final rune in value.runes) {
      if (rune == 0x3000 ||
          rune == 0x00A0 ||
          (rune >= 0x2000 && rune <= 0x200A) ||
          rune == 0x202F ||
          rune == 0x205F) {
        buffer.writeCharCode(0x20);
      } else if (rune >= 0xFF01 && rune <= 0xFF5E) {
        buffer.writeCharCode(rune - 0xFEE0);
      } else {
        buffer.writeCharCode(rune);
      }
    }
    return buffer.toString();
  }

  static bool validNickname(String value) {
    final normalized = normalizeCompatibility(value);
    final trimmed = normalized.trim();
    final length = trimmed.runes.length;
    if (length < 2 || length > 24) return false;
    if (_controlOrSeparatorPattern.hasMatch(normalized)) return false;
    if (_forbiddenPattern.hasMatch(normalized)) return false;
    return true;
  }

  static bool validPublicName(String name) {
    final normalized = normalizeCompatibility(name).trim();
    return normalized != '管理员' && validNickname(name);
  }

  /// 构造加入公开榜请求体；原名合规且未改时省略 displayName。
  static LeaderboardProfilePatchInput? buildPublicProfilePatch({
    required String name,
    required String originalName,
    bool enableTelemetry = false,
  }) {
    if (!validPublicName(name)) return null;
    final trimmed = name.trim();
    return LeaderboardProfilePatchInput(
      publicOptIn: true,
      enableTelemetry: enableTelemetry ? true : null,
      syncFromAccountProfile: true,
      displayName: trimmed == originalName ? null : trimmed,
    );
  }
}
