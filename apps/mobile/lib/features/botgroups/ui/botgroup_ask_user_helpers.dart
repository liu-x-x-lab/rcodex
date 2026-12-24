import 'package:flutter/material.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/botgroups/botgroup_ask_user_parser.dart';
import '../../../di/app_scope.dart';
import '../../../theme/app_wallpaper_probe.dart';

/// 判断群拍板选项是否涉及高危发布/重启/删除操作，命中时启用 0.8s 长按蓄力防误触。
bool isHighRiskAskOption(String label) {
  final lower = label.toLowerCase();
  const patterns = <String>[
    '正式发布',
    '正式上线',
    '正式重启',
    '重启 gateway',
    '重启正式',
    '删除工作区',
    '强制推送',
    '回滚主干',
    'git push',
    'npm publish',
  ];
  for (final pattern in patterns) {
    if (lower.contains(pattern)) {
      return true;
    }
  }
  return false;
}

typedef BotGroupAskReplyCallback = Future<bool> Function(String replyText);

/// 构造 Ask 拍板标准回复文案。
String formatBotGroupAskOptionReply(ParsedAskUserOption option) {
  return '选择方案 ${option.key}：${option.label}';
}

/// 构造多子问题回复草稿模板。
String formatBotGroupAskTemplate(ParsedAskUserDecision parsed) {
  if (parsed.options.length >= 2) {
    return parsed.options.map((opt) => '${opt.key}. ').join('\n');
  }
  return '';
}

class AskCardSurfaceTokens {
  const AskCardSurfaceTokens({
    required this.isDark,
    required this.hasWallpaper,
    required this.pendingBg,
    required this.pendingBorder,
    required this.optionBg,
    required this.optionSelectedBg,
    required this.optionSelectedBorder,
    required this.optionHighRiskBg,
    required this.optionHighRiskBorder,
    required this.radioIdleBorder,
    required this.recommendBg,
    required this.recommendFg,
    required this.resolvedExpandedBg,
    required this.resolvedExpandedBorder,
    required this.dividerColor,
    required this.onAccentFg,
  });

  final bool isDark;
  final bool hasWallpaper;
  final Color pendingBg;
  final Color pendingBorder;
  final Color optionBg;
  final Color optionSelectedBg;
  final Color optionSelectedBorder;
  final Color optionHighRiskBg;
  final Color optionHighRiskBorder;
  final Color radioIdleBorder;
  final Color recommendBg;
  final Color recommendFg;
  final Color resolvedExpandedBg;
  final Color resolvedExpandedBorder;
  final Color dividerColor;
  final Color onAccentFg;

  factory AskCardSurfaceTokens.resolve(
    BuildContext context,
    AppThemeTokens tokens,
  ) {
    final brightness = Theme.of(context).brightness;
    final isDark = brightness == Brightness.dark;
    // 独立挂载时可由主题探针提供壁纸状态；局部作用域始终以自身设置为准。
    final settings = AppScope.of(context).chatBackgroundSettings;
    final hasWallpaper =
        settings.hasActiveWallpaperFor(brightness) ||
        (AppScope.maybeOf(context) == null &&
            hasActiveAppWallpaper(brightness));

    final pendingBg = switch ((isDark, hasWallpaper)) {
      (true, true) => Color.alphaBlend(
        tokens.warning.withValues(alpha: 0.05),
        tokens.pageBackground,
      ).withValues(alpha: 0.40),
      (true, false) => Color.alphaBlend(
        tokens.warning.withValues(alpha: 0.045),
        tokens.surfaceRaised,
      ).withValues(alpha: 0.62),
      (false, true) => Colors.white.withValues(alpha: 0.68),
      (false, false) => Color.alphaBlend(
        tokens.warning.withValues(alpha: 0.035),
        tokens.surface,
      ).withValues(alpha: 0.94),
    };

    final pendingBorder = switch ((isDark, hasWallpaper)) {
      (true, true) => tokens.warning.withValues(alpha: 0.34),
      (true, false) => tokens.warning.withValues(alpha: 0.30),
      (false, true) => tokens.warning.withValues(alpha: 0.32),
      (false, false) => tokens.warning.withValues(alpha: 0.28),
    };

    final optionBg = switch ((isDark, hasWallpaper)) {
      (true, true) => Colors.white.withValues(alpha: 0.052),
      (true, false) => Colors.white.withValues(alpha: 0.042),
      (false, true) => Colors.white.withValues(alpha: 0.50),
      (false, false) => tokens.textPrimary.withValues(alpha: 0.032),
    };

    final optionSelectedBg = switch ((isDark, hasWallpaper)) {
      (true, true) => tokens.primary.withValues(alpha: 0.13),
      (true, false) => tokens.primary.withValues(alpha: 0.11),
      (false, true) => tokens.primary.withValues(alpha: 0.08),
      (false, false) => tokens.primary.withValues(alpha: 0.072),
    };

    final optionSelectedBorder = switch ((isDark, hasWallpaper)) {
      (true, true) => tokens.primary.withValues(alpha: 0.56),
      (true, false) => tokens.primary.withValues(alpha: 0.52),
      (false, true) => tokens.primary.withValues(alpha: 0.44),
      (false, false) => tokens.primary.withValues(alpha: 0.44),
    };

    final resolvedExpandedBg = switch ((isDark, hasWallpaper)) {
      (true, true) => tokens.pageBackground.withValues(alpha: 0.34),
      (true, false) => Colors.white.withValues(alpha: 0.048),
      (false, true) => Colors.white.withValues(alpha: 0.56),
      (false, false) => tokens.textPrimary.withValues(alpha: 0.036),
    };

    final resolvedExpandedBorder = switch ((isDark, hasWallpaper)) {
      (true, true) => Colors.white.withValues(alpha: 0.11),
      (true, false) => Colors.white.withValues(alpha: 0.085),
      (false, true) => Colors.black.withValues(alpha: 0.09),
      (false, false) => tokens.border.withValues(alpha: 0.55),
    };

    return AskCardSurfaceTokens(
      isDark: isDark,
      hasWallpaper: hasWallpaper,
      pendingBg: pendingBg,
      pendingBorder: pendingBorder,
      optionBg: optionBg,
      optionSelectedBg: optionSelectedBg,
      optionSelectedBorder: optionSelectedBorder,
      optionHighRiskBg: tokens.warning.withValues(alpha: isDark ? 0.14 : 0.09),
      optionHighRiskBorder: tokens.warning.withValues(
        alpha: isDark ? 0.58 : 0.48,
      ),
      radioIdleBorder: isDark
          ? Colors.white.withValues(alpha: 0.28)
          : tokens.textMuted.withValues(alpha: 0.45),
      recommendBg: isDark
          ? tokens.warning.withValues(alpha: 0.16)
          : tokens.warningSoft,
      recommendFg: tokens.warning,
      resolvedExpandedBg: resolvedExpandedBg,
      resolvedExpandedBorder: resolvedExpandedBorder,
      dividerColor: isDark
          ? Colors.white.withValues(alpha: 0.09)
          : tokens.border.withValues(alpha: 0.65),
      onAccentFg: isDark ? tokens.onDarkAction : Colors.white,
    );
  }
}
