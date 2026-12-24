import 'package:flutter/material.dart';

import '../../../theme/app_theme_tokens.dart';

/// 9 态语义光环视觉参数，全部从 [AppThemeTokens.motion] 派生。
@immutable
class TaskBotAvatarRingStyle {
  const TaskBotAvatarRingStyle({
    required this.ring,
    required this.glow,
    required this.secondary,
    required this.cutout,
  });

  final Color ring;
  final Color glow;
  final Color secondary;
  final Color cutout;

  static TaskBotAvatarRingStyle resolve(
    AppThemeTokens tokens,
    String stateKey,
  ) {
    final m = tokens.motion;
    final isDark =
        ThemeData.estimateBrightnessForColor(tokens.pageBackground) ==
        Brightness.dark;
    final cutout = isDark ? tokens.surface : tokens.surface;

    return switch (stateKey) {
      'warming' => TaskBotAvatarRingStyle(
        ring: m.ringWarming,
        glow: m.ringWarmingGlow,
        secondary: m.chargeRingEnd,
        cutout: cutout,
      ),
      'thinking' => TaskBotAvatarRingStyle(
        ring: m.ringThinking,
        glow: m.ringThinkingGlow,
        secondary: m.ringThinking,
        cutout: cutout,
      ),
      'working' => TaskBotAvatarRingStyle(
        ring: m.opticalAccent,
        glow: m.opticalGlow,
        secondary: m.opticalAccentBright,
        cutout: cutout,
      ),
      'patrolling' => TaskBotAvatarRingStyle(
        ring: m.ringPatrolling,
        glow: m.ringPatrollingGlow,
        secondary: m.ringPatrolling,
        cutout: cutout,
      ),
      'waiting' => TaskBotAvatarRingStyle(
        ring: m.ringWarning,
        glow: m.ringWarningGlow,
        secondary: m.ringWarning,
        cutout: cutout,
      ),
      'celebrating' => TaskBotAvatarRingStyle(
        ring: m.ringSuccess,
        glow: m.ringSuccessGlow,
        secondary: m.sweepLight,
        cutout: cutout,
      ),
      'resting' => TaskBotAvatarRingStyle(
        ring: tokens.textMuted,
        glow: Colors.transparent,
        secondary: tokens.textMuted,
        cutout: cutout,
      ),
      'error' => TaskBotAvatarRingStyle(
        ring: m.ringDanger,
        glow: m.ringDangerGlow,
        secondary: m.ringDanger,
        cutout: cutout,
      ),
      _ => TaskBotAvatarRingStyle(
        ring: m.ringSuccess,
        glow: m.ringSuccessGlow,
        secondary: m.ringSuccess,
        cutout: cutout,
      ),
    };
  }
}
