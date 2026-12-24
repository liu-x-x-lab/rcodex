import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../l10n/domains/usage_text.dart';
import '../../../models/token_usage_dashboard.dart';
import '../../../widgets/app_brand_mark.dart';
import '../../../widgets/token_usage_dashboard_sections.dart';
import '../../../widgets/token_usage_drawer_summary.dart';
import '../../../widgets/token_usage_heatmap_card.dart';
import '../../../widgets/token_usage_trend_chart.dart';

part 'token_usage_poster_palette.dart';
part 'token_usage_poster_painters.dart';
part 'token_usage_poster_cards.dart';
part 'token_usage_poster_hero_sections.dart';

/// 「精密印记 · Precision Telemetry」9:16 票根传播版战绩海报（360×640 逻辑画布，默认隐私脱敏）。
class TokenUsageSharePoster extends StatelessWidget {
  const TokenUsageSharePoster({
    super.key,
    required this.data,
    required this.period,
    required this.posterTheme,
    this.hideCost = false,
    this.displayName,
  });

  final TokenUsageDashboardModel data;
  final TokenUsagePeriod period;
  final TokenUsagePosterTheme posterTheme;
  final bool hideCost;
  final String? displayName;

  /// 隐私兜底清洗：如果回退用户名形如邮箱，仅保留 `@` 前缀。
  static String sanitizeDisplayName(String? raw) {
    final trimmed = raw?.trim() ?? '';
    if (trimmed.isEmpty) return '';
    final at = trimmed.indexOf('@');
    if (at > 0) return trimmed.substring(0, at);
    return trimmed;
  }

  @override
  Widget build(BuildContext context) {
    final palette = _paletteFor(posterTheme);
    final cacheRate = !data.hasCacheRate
        ? '--'
        : '${data.metrics.cacheHitRate.toStringAsFixed(0)}%';
    final streak = data.dailyActivity?.currentStreak ?? 0;
    final mixItems = _buildMixItems();
    final hasMix = mixItems.isNotEmpty;
    final thirdStat = _thirdMiniStat(context, streak, mixItems);
    final safeUser = sanitizeDisplayName(displayName);
    final dateStamp = _formatDateStamp(data.generatedAt);
    final personaLabel = _resolvePersonaBadge(context, streak);

    final zoneGap = hasMix ? 10.0 : 14.0;

    return AspectRatio(
      aspectRatio: 9 / 16,
      child: FittedBox(
        fit: BoxFit.contain,
        child: MediaQuery.withNoTextScaling(
          child: Container(
            key: const ValueKey('token-usage-share-poster-canvas'),
            width: 360,
            height: 640,
            color: palette.canvas,
            child: Stack(
              children: [
                // 背景氛围层：上区微建筑点阵 + 右上角暖朱砂柔光 + 超大 r-Branch 水印
                Positioned(
                  left: 0,
                  right: 0,
                  top: 0,
                  height: 230,
                  child: CustomPaint(
                    painter: _ArchitecturalDotGridPainter(
                      color: palette.ink.withValues(alpha: 0.04),
                    ),
                  ),
                ),
                Positioned(
                  right: -28,
                  top: -18,
                  width: 270,
                  height: 270,
                  child: IgnorePointer(
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        gradient: RadialGradient(
                          center: const Alignment(0.35, -0.35),
                          radius: 0.85,
                          colors: [
                            palette.accent.withValues(
                              alpha: palette.isDark ? 0.035 : 0.025,
                            ),
                            Colors.transparent,
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
                Positioned(
                  right: -28,
                  top: -18,
                  child: IgnorePointer(
                    child: AppBrandMark(
                      size: 156,
                      showSurface: false,
                      inkColorOverride: palette.watermarkInk,
                      accentColorOverride: palette.watermarkAccent,
                      showShadow: false,
                    ),
                  ),
                ),
                // 五区前景流（主内容区 0..508dp + 底部票根 132dp）
                Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(20, 20, 20, 14),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            // Zone 1 · 刊头品牌识别带
                            Row(
                              children: [
                                AppBrandMark(
                                  size: 30,
                                  borderRadius: 9,
                                  showSurface: true,
                                  surfaceColorOverride: palette.surfaceSoft,
                                  accentColorOverride: palette.accent,
                                  inkColorOverride: palette.ink,
                                  borderColorOverride: Colors.transparent,
                                  showShadow: false,
                                ),
                                const SizedBox(width: 9),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(
                                        'rCodex',
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(
                                          fontSize: 15.5,
                                          height: 1.05,
                                          fontWeight: FontWeight.w700,
                                          letterSpacing: -0.3,
                                          color: palette.ink,
                                        ),
                                      ),
                                      const SizedBox(height: 1),
                                      Text(
                                        context.tr('AI 研发战报'),
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(
                                          fontSize: 9.5,
                                          height: 1.05,
                                          fontWeight: FontWeight.w500,
                                          letterSpacing: 0.7,
                                          color: palette.muted,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Container(
                                  height: 24,
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 10,
                                  ),
                                  decoration: BoxDecoration(
                                    color: palette.surface,
                                    borderRadius: BorderRadius.circular(999),
                                  ),
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Container(
                                        width: 5.2,
                                        height: 5.2,
                                        decoration: BoxDecoration(
                                          color: palette.accent,
                                          shape: BoxShape.circle,
                                        ),
                                      ),
                                      const SizedBox(width: 6),
                                      Text(
                                        _periodBadge(context),
                                        maxLines: 1,
                                        softWrap: false,
                                        style: TextStyle(
                                          fontSize: 11,
                                          fontWeight: FontWeight.w600,
                                          color: palette.secondary,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),

                            // Zone 2 · 纪念碑主数字 + 数据人设勋章 + 含金量胶囊
                            _metrics(context, palette, cacheRate, personaLabel),
                            // Zone 3 · 12 周满宽热力卡（或老 Gateway 趋势面积卡）
                            _activity(context, palette, streak),
                            // Zone 4 · 多模型协同条 + 3 格硬核战绩
                            Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                if (hasMix) ...[
                                  _PosterMultiModelMixCard(
                                    key: const ValueKey(
                                      'token-usage-poster-mix-card',
                                    ),
                                    items: mixItems,
                                    palette: palette,
                                  ),
                                  SizedBox(height: zoneGap),
                                ],
                                Row(
                                  children: [
                                    Expanded(
                                      child: _PosterMiniCard(
                                        label: context.tr('活跃会话'),
                                        value: UsageText.tokenUsageSessionTimes(
                                          math.max(
                                            0,
                                            data.metrics.activeSessions,
                                          ),
                                        ),
                                        valueColor: palette.ink,
                                        palette: palette,
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: _PosterMiniCard(
                                        label: context.tr('缓存命中'),
                                        value: cacheRate,
                                        valueColor: palette.success,
                                        palette: palette,
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: _PosterMiniCard(
                                        label: thirdStat.$1,
                                        value: thirdStat.$2,
                                        valueColor: thirdStat.$3,
                                        palette: palette,
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                    // Zone 5 · 132dp 虚线票孔裁切 + 品牌传播票根
                    _PosterTicketStub(
                      key: const ValueKey('token-usage-poster-ticket-stub'),
                      palette: palette,
                      safeUser: safeUser,
                      dateStamp: dateStamp,
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  String _resolvePersonaBadge(BuildContext context, int streak) {
    final peakHour = data.hourlyRhythm?.peakHour;
    if (peakHour != null) {
      final hh = peakHour.hour.toString().padLeft(2, '0');
      if (peakHour.hour >= 22 || peakHour.hour <= 4) {
        return UsageText.tokenUsagePosterNightOwl(hh);
      }
      if (peakHour.hour >= 5 && peakHour.hour <= 8) {
        return UsageText.tokenUsagePosterEarlyBird(hh);
      }
    }
    if (streak >= 7) {
      return UsageText.tokenUsagePosterStreakBadge(streak);
    }
    if (data.hasCacheRate && data.metrics.cacheHitRate >= 60) {
      return UsageText.tokenUsagePosterCacheBadge(
        data.metrics.cacheHitRate.toStringAsFixed(0),
      );
    }
    return context.tr('AI 协同研发');
  }

  List<_MixEntry> _buildMixItems() {
    if (data.modelRankings.isNotEmpty) {
      final sorted = List<TokenUsageRankingModel>.from(data.modelRankings)
        ..sort((a, b) => b.tokens.compareTo(a.tokens));
      final visible = sorted.where((m) => m.tokens > 0).take(3).toList();
      final total = math.max(
        data.totalTokens,
        sorted.fold<int>(0, (sum, item) => sum + item.tokens),
      );
      if (visible.isNotEmpty && total > 0) {
        return [
          for (final item in visible)
            _MixEntry(
              label: item.label,
              ratio: (item.tokens / total).clamp(0.0, 1.0),
            ),
        ];
      }
    }
    if (data.providerBreakdown.isNotEmpty) {
      final sorted = List<TokenUsageProviderBreakdownModel>.from(
        data.providerBreakdown,
      )..sort((a, b) => b.tokens.compareTo(a.tokens));
      final visible = sorted.where((p) => p.tokens > 0).take(3).toList();
      final total = math.max(
        1,
        sorted.fold<int>(0, (sum, item) => sum + item.tokens),
      );
      if (visible.isNotEmpty) {
        return [
          for (final item in visible)
            _MixEntry(
              label: item.label,
              ratio: item.sharePercent > 0
                  ? (item.sharePercent / 100).clamp(0.0, 1.0)
                  : (item.tokens / total).clamp(0.0, 1.0),
            ),
        ];
      }
    }
    return const [];
  }

  String _periodBadge(BuildContext context) {
    return usageLabel(context, period, data.selectedDate);
  }

  (String, String, Color) _thirdMiniStat(
    BuildContext context,
    int streak,
    List<_MixEntry> mixItems,
  ) {
    final ink = posterTheme == TokenUsagePosterTheme.editorialDark
        ? const Color(0xFFF5F3EE)
        : const Color(0xFF181816);
    final accent = posterTheme == TokenUsagePosterTheme.editorialDark
        ? const Color(0xFFF06440)
        : const Color(0xFFD94E2A);
    if (data.dailyActivity != null && streak > 0) {
      return (context.tr('连续活跃'), UsageText.tokenUsageDayUnit(streak), accent);
    }
    final peak = data.hourlyRhythm?.peakHour;
    if (peak != null) {
      return (
        context.tr('高能时段'),
        '${peak.hour.toString().padLeft(2, '0')}:00',
        accent,
      );
    }
    final topEngine = mixItems.isNotEmpty ? mixItems.first.label : '--';
    return (context.tr('主力引擎'), topEngine, ink);
  }

  String _formatDateStamp(DateTime? generatedAt) {
    final dt = (generatedAt ?? DateTime.now()).toLocal();
    final m = dt.month.toString().padLeft(2, '0');
    final d = dt.day.toString().padLeft(2, '0');
    return '${dt.year}.$m.$d';
  }
}
