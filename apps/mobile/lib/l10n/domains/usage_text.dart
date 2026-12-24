import 'package:rcodex_protocol/l10n/protocol_text.dart';

import '../app_text.dart';

abstract final class UsageText {
  static String boardPaired(String name) {
    return AppText.isCurrentEnglish
        ? '$name paired. Board can reconnect.'
        : '已绑定 $name，小看板可以自己回家了。';
  }

  static String missingField(String key) {
    AppText.initialize();
    return ProtocolText.missingField(key);
  }

  static String versionManifestHttp(int statusCode) {
    return AppText.isCurrentEnglish
        ? 'Failed to load version manifest: HTTP $statusCode'
        : '加载版本清单失败：HTTP $statusCode';
  }

  static String cacheTotalDetail(String currentNamespaceSize) {
    return AppText.isCurrentEnglish
        ? 'Current space $currentNamespaceSize'
        : '当前空间 $currentNamespaceSize';
  }

  static String cacheImageDetail(int fileCount) {
    return AppText.isCurrentEnglish ? '$fileCount files' : '$fileCount 个文件';
  }

  static String settingsCacheSummary(String totalSize, int fileCount) {
    return AppText.isCurrentEnglish
        ? 'Images & avatars: $totalSize ($fileCount files)'
        : '图片与头像缓存：$totalSize（$fileCount 个文件）';
  }

  static String confirmPluginUninstall(String pluginName) {
    return AppText.isCurrentEnglish
        ? 'Uninstall $pluginName?'
        : '确认卸载 $pluginName？';
  }

  static String acpConcurrencySaved(int count) {
    return AppText.isCurrentEnglish
        ? 'Saved as $count, applied live'
        : '已保存为 $count，配置已热生效';
  }

  static String cliNotInstalledLatest(String latest) {
    return AppText.isCurrentEnglish
        ? 'Not installed · latest $latest'
        : '未安装 · 最新 $latest';
  }

  static String reasoningEffortDisplayName(String? value) {
    AppText.initialize();
    return ProtocolText.reasoningEffortDisplayName(value);
  }

  static String reasoningEffortCompactLabel(String? value) {
    final source = _reasoningEffortSource(value);
    if (value != null && source == value) return source;
    if (AppText.isCurrentEnglish) {
      return AppText.currentCompact(source);
    }
    return '$source ${_reasoningEffortEnglishToken(value)}';
  }

  static String reasoningEffortShortLabel(String? value) {
    return AppText.currentCompact(_reasoningEffortSource(value));
  }

  /// 对齐 Console 一体化选择器的紧凑档位标识（如 Low / Medium / High / XHigh / Max / Ultra）。
  static String reasoningEffortToken(String? value) {
    final normalized = value?.trim().toLowerCase() ?? '';
    if (normalized.isEmpty) {
      return AppText.currentCompact('默认');
    }
    switch (normalized) {
      case 'none':
      case 'off':
        return 'Off';
      case 'minimal':
        return 'Minimal';
      case 'low':
        return 'Low';
      case 'medium':
        return 'Medium';
      case 'high':
        return 'High';
      case 'xhigh':
        return 'XHigh';
      case 'max':
        return 'Max';
      case 'ultra':
        return 'Ultra';
      default:
        return AppText.currentCompact(value!);
    }
  }

  static String _reasoningEffortSource(String? value) =>
      ProtocolText.reasoningEffortSource(value);

  static String _reasoningEffortEnglishToken(String? value) =>
      ProtocolText.reasoningEffortEnglishToken(value);

  static String packageDownloadProgress(String packageLabel, int? percent) {
    if (AppText.isCurrentEnglish) {
      return percent == null
          ? 'Downloading $packageLabel'
          : 'Downloading $packageLabel $percent%';
    }
    return percent == null
        ? '正在下载 $packageLabel'
        : '正在下载 $packageLabel $percent%';
  }

  static String downloadPackage(String packageLabel) {
    return AppText.isCurrentEnglish
        ? 'Download $packageLabel'
        : '下载 $packageLabel';
  }

  static String packageUnavailable(String packageLabel) {
    return AppText.isCurrentEnglish
        ? 'No $packageLabel download available'
        : '暂无可下载 $packageLabel';
  }

  static String tokenUsagePeriodComparison(double comparison) {
    if (comparison == 0) {
      return AppText.isCurrentEnglish
          ? 'No change from the previous period'
          : '与上一周期持平';
    }
    final value =
        '${comparison > 0 ? '+' : ''}${comparison.toStringAsFixed(1)}%';
    return AppText.isCurrentEnglish
        ? '$value vs previous period'
        : '较上一周期 $value';
  }

  static String tokenUsageYesterdayComparison(double comparison) {
    if (comparison == 0) {
      return AppText.isCurrentEnglish ? 'No change from yesterday' : '与昨日持平';
    }
    final value =
        '${comparison > 0 ? '+' : ''}${comparison.toStringAsFixed(1)}%';
    return AppText.isCurrentEnglish ? '$value vs yesterday' : '较昨日 $value';
  }

  static String tokenUsageUpdatedAt(String time) {
    return AppText.isCurrentEnglish ? 'Updated at $time' : '更新于 $time';
  }

  static String tokenUsageSessionCount(int count) {
    if (AppText.isCurrentEnglish) {
      return count == 1 ? '1 session' : '$count sessions';
    }
    return '$count 个会话';
  }

  static String tokenCountSemantics(int count) {
    if (AppText.isCurrentEnglish) {
      return count == 1 ? '1 token' : '$count tokens';
    }
    return '$count Token';
  }

  static String tokenUsageStreakDays(int days) {
    return AppText.isCurrentEnglish ? '${days}d streak' : '连续活跃 $days 天';
  }

  static String tokenUsageDayUnit(int days) {
    return AppText.isCurrentEnglish ? '${days}d' : '$days 天';
  }

  static String tokenUsageCacheSavedBanner(String amount, String rate) {
    return AppText.isCurrentEnglish
        ? 'Saved $amount · $rate% cache'
        : '缓存省 $amount · 命中 $rate%';
  }

  static String tokenUsageCacheOnlyBanner(String rate, int sessions) {
    final sessionLabel = tokenUsageSessionCount(sessions);
    return AppText.isCurrentEnglish
        ? 'Cache hit $rate% · $sessionLabel'
        : '缓存命中 $rate% · $sessionLabel';
  }

  static String tokenUsageHeatmapSpan(int days) {
    if (days >= 84) {
      return AppText.isCurrentEnglish ? 'Last 12 weeks' : '近 12 周';
    }
    return AppText.isCurrentEnglish ? 'Last ${days}d' : '近 $days 天';
  }

  static String tokenUsageTrendDetailReadout({
    required String label,
    required String total,
    String? input,
    String? cached,
    String? output,
  }) {
    if (input != null && cached != null && output != null) {
      return AppText.isCurrentEnglish
          ? '$label · $total (In $input · Cache $cached · Out $output)'
          : '$label · 总 $total · 入 $input · 缓 $cached · 出 $output';
    }
    return AppText.isCurrentEnglish ? '$label · $total' : '$label · 总 $total';
  }

  static String tokenUsagePosterNightOwl(String hh) {
    return AppText.isCurrentEnglish
        ? 'Night Owl · $hh:00 Peak'
        : '深夜攻坚 · $hh:00 峰值';
  }

  static String tokenUsagePosterEarlyBird(String hh) {
    return AppText.isCurrentEnglish
        ? 'Early Bird · $hh:00 Peak'
        : '晨光编码 · $hh:00 峰值';
  }

  static String tokenUsagePosterStreakBadge(int days) {
    return AppText.isCurrentEnglish ? '$days-Day Streak' : '连续攻坚 $days 天';
  }

  static String tokenUsagePosterCacheBadge(String pct) {
    return AppText.isCurrentEnglish
        ? 'Cache Pro · $pct% Hit'
        : '高效缓存 · 命中 $pct%';
  }

  static String tokenUsageHeatmapActiveSpan(int totalDays, int activeDays) {
    return AppText.isCurrentEnglish
        ? 'Last ${totalDays}d · $activeDays active'
        : '近 $totalDays 天 · 活跃 $activeDays 天';
  }

  static String tokenUsageDrivenSessions(int count) {
    return AppText.isCurrentEnglish
        ? (count == 1 ? '1 session' : '$count sessions')
        : '驱动 $count 次会话';
  }

  static String tokenUsageSessionTimes(int count) {
    return AppText.isCurrentEnglish ? '$count' : '$count 次';
  }

  static String notificationChannelCount(int count) {
    if (AppText.isCurrentEnglish) {
      return count == 1
          ? '1 notification channel'
          : '$count notification channels';
    }
    return '$count 个通知渠道';
  }
}
