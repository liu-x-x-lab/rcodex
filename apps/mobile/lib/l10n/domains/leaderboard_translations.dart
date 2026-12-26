import 'package:rcodex_protocol/models/leaderboard_honors.dart';

import '../app_text.dart';

/// 排行榜与成就馆英文字典（全量合并至 AppText，英文环境零中文残留）。
const Map<String, String> leaderboardEnglish = <String, String>{
  '排行榜': 'Leaderboard',
  '成就馆': 'Badges',
  '今日榜': 'Today',
  '本周榜': 'This Week',
  '总榜': 'All Time',
  '立即同步': 'Sync Now',
  '公开设置': 'Privacy & Profile',
  '加入公开榜': 'Join Leaderboard',
  '开启并加入公开榜': 'Enable & Join',
  '匿名统计与排行榜': 'Telemetry & Leaderboard',
  '模拟排名': 'Est. Rank',
  '模拟段位': 'Est. Tier',
  '我的排名': 'My Rank',
  '定位我': 'Find Me',
  '休假冻结': 'Freeze Rank',
  '冻结中': 'Frozen',
  '全服流动王冠': 'Flowing Crowns',
  '永久碑文': 'Permanent Record',
  '进化主章': 'Mastery',
  '复合挑战': 'Challenges',
  '已解锁': 'Unlocked',
  '未解锁': 'Locked',
  '在榜单展示': 'Show on Leaderboard',
  '最多展示 3 枚，请先取消一枚': 'Up to 3 badges can be displayed',
  '仅已解锁的徽章可展示在榜单上': 'Only unlocked badges can be displayed',
  '仅公开榜单头像、昵称与聚合用量，随时可撤出。':
      'Only your leaderboard profile and aggregated usage are public. You can opt out anytime.',
  '暂停保级倒计时和降段 24 小时。确认后立即扣除一天，不可撤回。':
      'Pauses demotion countdown for 24 hours. Uses 1 freeze day immediately and cannot be undone.',
  '确认冻结': 'Confirm Freeze',
  '已开启休假冻结，保级倒计时已暂停 24 小时':
      'Rank freeze active. Demotion countdown paused for 24 hours.',
  '倒计时已暂停': 'Countdown paused',
  '段位标准': 'Tier Standards',
  '修改昵称将同步更新账号昵称与公开榜单展示。':
      'Updating your nickname also updates your account display name.',
  '暂无符合条件的徽章': 'No matching badges',
  '初始段位': 'Starting Tier',
  '≥ 5B · 前 45%': '≥ 5B · Top 45%',
  '≥ 15B · 前 18%': '≥ 15B · Top 18%',
  '≥ 40B · 前 5%': '≥ 40B · Top 5%',
  '≥ 100B · 前 1% · 前 10 名': '≥ 100B · Top 1% · Top 10',
  '已同步最新榜单数据': 'Leaderboard synced',
  '未在当前周期公开榜前 100 名中找到你': 'You are not in the top 100 for this period',
  '返回个人统计': 'Back to Personal',
  '当前服务端暂未启用排行榜功能': 'Leaderboard is not enabled on this server',
  '当前服务端暂未启用排行榜功能。': 'Leaderboard is not enabled on this server.',
  '暂时无法连接榜单服务': 'Unable to reach leaderboard service',
  '暂时无法连接榜单服务，请稍后重试。': 'Unable to reach leaderboard service. Please retry.',
  '暂无公开排名': 'No public rankings yet',
  '当前周期暂无数据，可切换其他周期查看': 'No data for this period yet. Try another period.',
  '暂未解锁徽章': 'No unlocked badges yet',
  '开启匿名统计后自动结算成就': 'Enable anonymous telemetry to unlock badges',
  '匿名统计已关闭': 'Anonymous telemetry is off',
  '匿名统计已由环境变量锁定': 'Telemetry locked by environment',
  '已由环境变量关闭': 'Disabled by environment',
  '查看排行榜': 'View Leaderboard',
  '距前一名': 'To Next',
  '段位标准与赛季履历': 'Tier & Season History',
  '赛季最高段位': 'Season Peaks',
  '暂无历史赛季记录': 'No season history yet',
  '当前席位': 'Current Holders',
  '暂无席位持有者': 'No current holders',
  '持有中': 'Holding',
  '历史持有次数': 'Times Held',
  '最长连续天数': 'Best Streak',
  '距入席差额': 'Gap to Seat',
  '开发者荣誉名片': 'Developer Profile',
  '佩戴徽章': 'Displayed Badges',
  '总消耗': 'Total Tokens',
  '连胜天数': 'Streak',
  '阶梯进度': 'Stage Ladder',
  '全网达成率': 'Global Unlock Rate',
  '已达成': 'Reached',
  '未达成': 'Locked',
  '改昵称': 'Edit Name',
  '榜单昵称': 'Public Nickname',
  '请输入 2–24 位个性昵称': 'Enter a 2–24 char nickname',
  '修改昵称将同步更新账号昵称；头像将同步裁剪后的缩略图。':
      'Changing nickname updates your account name; custom avatars sync a cropped thumbnail.',
  '匿名统计': 'Anonymous Telemetry',
  '自动上报频率': 'Report Interval',
  '公开参与排行榜': 'Public Leaderboard',
  '撤出公开榜': 'Opt Out',
  '每 1 小时': 'Every 1h',
  '每 3 小时': 'Every 3h',
  '每 6 小时': 'Every 6h',
  '每天': 'Daily',
  '已加入公开榜': 'Joined leaderboard',
  '已撤出公开榜': 'Opted out of leaderboard',
  '已开启休假冻结': 'Rank freeze activated',
  '同步完成': 'Sync completed',
  '同步失败，请重试': 'Sync failed. Please retry.',
  '同步失败，请稍后重试。': 'Sync failed. Please retry.',
  '未保存的修改': 'Unsaved Changes',
  '离开后当前输入将不会保存，确定离开吗？': 'Discard unsaved changes and close?',
  '放弃离开': 'Discard',
  '不再提示': 'Dismiss',
  '我': 'Me',
  '保级预警': 'Demotion Risk',
  '加入公开榜查看你的全网排名与成就': 'Join the leaderboard to track your global rank & badges',
  '已保存设置': 'Settings saved',
  '已更新昵称': 'Nickname updated',
  '已更新榜单展示徽章': 'Displayed badges updated',
  '保存佩戴失败，请稍后重试。': 'Failed to save displayed badges. Please retry.',
  '当前展示数据可能不是最新': 'Showing cached data',
  '排行榜数据格式暂不兼容，请升级应用或网关。':
      'Leaderboard response format is incompatible. Please update the app or gateway.',
  '成就数据格式暂不兼容，请升级应用或网关。':
      'Badges response format is incompatible. Please update the app or gateway.',
  '同步回执格式异常，请刷新确认状态。':
      'Unexpected sync response. Please refresh to confirm.',
  '休假冻结回执格式异常，请刷新确认状态。':
      'Unexpected freeze response. Please refresh to confirm.',
  '提交内容过长，请精简后重试。': 'Submission is too large. Please shorten and retry.',
  '资料更新回执格式异常，请刷新确认状态。':
      'Unexpected profile update response. Please refresh to confirm.',
  '头像缩略图过大，请重新选择图片。':
      'Avatar thumbnail is too large. Please choose another image.',
  '仅支持重新编码后的 PNG 或 WebP 头像缩略图。':
      'Only re-encoded PNG or WebP avatar thumbnails are supported.',
  '头像同步回执格式异常。': 'Unexpected avatar sync response.',
  '头像标识无效。': 'Invalid avatar identifier.',
  '头像体积超出限制。': 'Avatar size exceeds limit.',
  '头像文件格式无效。': 'Invalid avatar image format.',
  '头像校验不一致。': 'Avatar checksum mismatch.',
  '统计配置格式暂不兼容。': 'Telemetry settings format is incompatible.',
  '请至少修改一项统计设置。': 'Please change at least one telemetry setting.',
  '请选择有效的上报频率。': 'Please choose a valid report interval.',
  '提交内容过长。': 'Request body is too large.',
  '统计配置回执格式异常。': 'Unexpected telemetry settings response.',
  '服务响应了未预期的重定向，已拦截以保护登录凭据。':
      'Unexpected server redirect blocked to protect credentials.',
};

/// 排行榜领域参数化与稳定 ID 映射工具（不翻译用户昵称，未知项回退通用文案）。
abstract final class LeaderboardText {
  static const Map<String, String> _tierZh = <String, String>{
    'tier_origin': '启程',
    'tier_craftsman_ti': '精工',
    'tier_artisan_bronze': '匠师',
    'tier_chief_obsidian': '首席',
    'tier_grandmaster_vermilion': '宗师',
    'tier_singularity_gold': '奇点',
  };

  static const Map<String, String> _tierEn = <String, String>{
    'tier_origin': 'Origin',
    'tier_craftsman_ti': 'Craftsman',
    'tier_artisan_bronze': 'Artisan',
    'tier_chief_obsidian': 'Chief',
    'tier_grandmaster_vermilion': 'Grandmaster',
    'tier_singularity_gold': 'Singularity',
  };

  static const Map<String, String> _crownEn = <String, String>{
    'crown_daily_sovereign': 'Daily Sovereign',
    'crown_weekly_consul': 'Weekly Consul',
    'crown_efficiency_apex': 'Efficiency Apex',
    'crown_eternal_torch': 'Eternal Torch',
  };

  static const Map<String, String> _badgeEn = <String, String>{
    'mastery_forge': 'Compute Forge',
    'mastery_burst': 'Peak Surge',
    'mastery_stellar_streak': 'Stellar Streak',
    'mastery_cache_alchemy': 'Cache Alchemy',
    'mastery_multicore_cmd': 'Multicore Cmd',
    'challenge_high_steady': 'High Steady',
    'challenge_efficiency_prodigy': 'Efficiency Prodigy',
    'challenge_triple_crown': 'Triple Crown',
    'challenge_weekly_sovereign': 'Weekly Sovereign',
    'challenge_full_day_pulse': 'Full-Day Pulse',
    'challenge_tri_core_resonance': 'Tri-Core Resonance',
  };

  static const Map<String, String> _materialEn = <String, String>{
    '钛银': 'Titanium',
    '青铜': 'Bronze',
    '黑曜石': 'Obsidian',
    '朱砂赤金': 'Vermilion Gold',
    '奇点流金': 'Singularity Gold',
  };

  static String tierName(String tierId, {String? fallback}) {
    if (AppText.isCurrentEnglish) {
      return _tierEn[tierId] ?? 'Tier';
    }
    return _tierZh[tierId] ?? (fallback?.isNotEmpty == true ? fallback! : '段位');
  }

  static String crownName(String crownId, {String? fallback}) {
    if (AppText.isCurrentEnglish) {
      return _crownEn[crownId] ?? 'Crown';
    }
    return fallback?.isNotEmpty == true ? fallback! : crownId;
  }

  static String badgeName(String badgeId, {String? fallback}) {
    if (AppText.isCurrentEnglish) {
      return _badgeEn[badgeId] ?? 'Badge';
    }
    return fallback?.isNotEmpty == true ? fallback! : badgeId;
  }

  static String materialName(String raw) {
    if (AppText.isCurrentEnglish) {
      return _materialEn[raw] ?? raw;
    }
    return raw;
  }

  static String periodLabel(LeaderboardPeriod period) {
    return switch (period) {
      LeaderboardPeriod.today => AppText.current('今日榜'),
      LeaderboardPeriod.week => AppText.current('本周榜'),
      LeaderboardPeriod.all => AppText.current('总榜'),
    };
  }

  static String participantsCount(int count) {
    return AppText.isCurrentEnglish ? '$count ranked' : '$count 人上榜';
  }

  static String beatPercentLabel(double percent) {
    final fixed = percent.toStringAsFixed(1);
    return AppText.isCurrentEnglish
        ? 'Beats $fixed% of devs'
        : '超越 $fixed% 开发者';
  }

  static String percentileTopLabel(double percentile) {
    final fixed = percentile.toStringAsFixed(1);
    return AppText.isCurrentEnglish ? 'Top $fixed%' : '前 $fixed%';
  }

  static String freezeButtonLabel(int quota) {
    return AppText.isCurrentEnglish ? 'Freeze ($quota)' : '休假冻结 ($quota)';
  }

  static String freezeQuotaBalance(int remaining, int total) {
    return AppText.isCurrentEnglish
        ? 'Remaining this month: $remaining / $total d'
        : '本月剩余 $remaining / $total 天';
  }

  static String tierRollingSummary(int rolling7dTokens, double? percentileTop) {
    final tokensLabel = formatTokens(rolling7dTokens);
    if (percentileTop == null) {
      return AppText.isCurrentEnglish ? '7d $tokensLabel' : '近 7 天 $tokensLabel';
    }
    final pct = percentileTopLabel(percentileTop);
    return AppText.isCurrentEnglish
        ? '7d $tokensLabel · $pct'
        : '近 7 天 $tokensLabel · $pct';
  }

  static String nextTierGapLabel(int gapTokens) {
    final formatted = formatTokens(gapTokens);
    return AppText.isCurrentEnglish
        ? '$formatted to next tier'
        : '距下一段还差 $formatted';
  }

  static String warningGapTokensLabel(int gapTokens) {
    final formatted = formatTokens(gapTokens);
    return AppText.isCurrentEnglish ? 'Gap $formatted' : '差额 $formatted';
  }

  static String cacheHitLabel(int? cachePercent) {
    final hit = cachePercent == null ? '--' : '$cachePercent%';
    return AppText.isCurrentEnglish ? 'Hit $hit' : '命中 $hit';
  }

  static String streakShortLabel(int streak) {
    return AppText.isCurrentEnglish ? '${streak}d' : '$streak 天';
  }

  static String remainingHoursMinutes(int ms) {
    final totalMinutes = (ms <= 0 ? 0 : (ms / 60000).ceil());
    final h = totalMinutes ~/ 60;
    final m = (totalMinutes % 60).toString().padLeft(2, '0');
    return '${h}h ${m}m';
  }

  static String frozenRemainingLabel(int ms) {
    final dur = remainingHoursMinutes(ms);
    return AppText.isCurrentEnglish ? 'Frozen · $dur' : '冻结中 · $dur';
  }

  static String cacheAndStreak({required int? cachePercent, required int streak}) {
    final hit = cachePercent == null ? '--' : '$cachePercent%';
    if (AppText.isCurrentEnglish) {
      return 'Hit $hit · ${streak}d';
    }
    return '命中 $hit · $streak 天';
  }

  static String daysCount(int days) {
    return AppText.isCurrentEnglish ? '${days}d' : '$days 天';
  }

  static String pageIndicator(int page, int totalPages) {
    return AppText.isCurrentEnglish ? '$page / $totalPages' : '第 $page / $totalPages 页';
  }

  static String badgesOverview({
    required int masteryUnlocked,
    required int masteryTotal,
    required int challengeUnlocked,
    required int challengeTotal,
    required int equippedCount,
  }) {
    if (AppText.isCurrentEnglish) {
      return 'Mastery $masteryUnlocked/$masteryTotal · Challenges $challengeUnlocked/$challengeTotal · Shown $equippedCount/3';
    }
    return '进化主章 $masteryUnlocked/$masteryTotal 阶 · 复合挑战 $challengeUnlocked/$challengeTotal · 展示 $equippedCount/3';
  }

  static String formatTokens(int tokens) {
    if (tokens >= 1000000000) {
      return '${(tokens / 1000000000).toStringAsFixed(2)}B';
    }
    if (tokens >= 1000000) {
      return '${(tokens / 1000000).toStringAsFixed(1)}M';
    }
    if (tokens >= 1000) {
      return '${(tokens / 1000).toStringAsFixed(1)}K';
    }
    return '$tokens';
  }

  static String lostCrownToast({
    required String crownId,
    required String crownNameFallback,
    required String takenByName,
    required String gapLabel,
  }) {
    final title = crownName(crownId, fallback: crownNameFallback);
    if (AppText.isCurrentEnglish) {
      return '$title claimed by $takenByName · Gap $gapLabel';
    }
    return '$title 易主 · $takenByName · 差额 $gapLabel';
  }

  static String locateMeRank(int rank) {
    return AppText.isCurrentEnglish ? 'Find Me · #$rank' : '定位我 · #$rank';
  }

  static String unlockedBadgeToast({
    required String badgeId,
    required String badgeNameFallback,
    int? stage,
  }) {
    final title = badgeName(badgeId, fallback: badgeNameFallback);
    const numerals = <String>['', 'I', 'II', 'III', 'IV', 'V'];
    if (stage != null && stage >= 1 && stage <= 5) {
      final numLabel = numerals[stage];
      return AppText.isCurrentEnglish
          ? '$title upgraded to Tier $numLabel'
          : '$title 晋升至 $numLabel 阶';
    }
    return AppText.isCurrentEnglish
        ? 'Unlocked badge: $title'
        : '解锁新徽章：$title';
  }
}
